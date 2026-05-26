const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, authMiddleware } = require('../middleware/auth');

const OPENROUTER_MODELS = [
  { id: 'openrouter/free', name: 'OpenRouter Free' },
  { id: 'google/gemini-2.0-flash-001', name: 'Gemini 2.0 Flash' },
  { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B' },
  { id: 'qwen/qwen-2.5-72b-instruct', name: 'Qwen 2.5 72B' },
  { id: 'anthropic/claude-3.5-haiku', name: 'Claude 3.5 Haiku' },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
];

const SYSTEM_PROMPT = `Eres un QA engineer experto. Dado un bug report y una lista de test cases existentes, debes:

1) Analizar si los test cases existentes ya cubren parcial o totalmente el escenario del bug.
2) Decidir cuáles reutilizar y cuáles crear nuevos para cubrir lo que falta.

Responde SOLO con un JSON con esta estructura exacta:
{
  "reuse": ["uuid1", "uuid2"],
  "new": [
    {
      "title": "Título descriptivo del caso",
      "description": "Descripción del escenario a probar",
      "steps": ["Paso 1: ...", "Paso 2: ...", "Paso 3: ..."],
      "expected_result": "Resultado esperado detallado",
      "priority": "Normal"
    }
  ]
}

Reglas:
- "reuse": IDs de test cases existentes que consideres relevantes para este bug. Si ninguno aplica, devuelve [].
- "new": test cases nuevos para cubrir escenarios no cubiertos por los existentes.
- En total (reuse + new) debe haber entre 2 y 6 test cases.
- Priority debe ser uno de: Smoke, Crítica, Normal.
- Los steps deben ser accionables y específicos.
- Incluye casos positivos y negativos cuando aplique.
- Si el bug tiene información de ambiente (navegador, SO, URL), úsala en los pasos.`;

router.post('/generate', authMiddleware, async (req, res) => {
  try {
    const { bug_id, source, model } = req.body;

    if (!bug_id || !source) {
      return res.status(400).json({ error: 'bug_id y source son requeridos' });
    }

    const table = source === 'jira' ? 'jira_cache' : 'bugs_cache';

    const { data: bug, error: bugError } = await supabase
      .from(table)
      .select('*')
      .eq('id', bug_id)
      .single();

    if (bugError || !bug) {
      return res.status(404).json({ error: 'Bug no encontrado' });
    }

    const { data: existingTCs } = await supabase
      .from('test_cases')
      .select('id, title, description, steps, expected_result, priority, bug_id')
      .eq('bug_id', bug_id);

    const existingList = existingTCs || [];

    const bugContent = `
ID: ${bug.id}
Título: ${bug.title}
Estado: ${bug.status}
Severidad: ${bug.severity || 'N/A'}
Asignado: ${bug.assignee || 'Sin asignar'}
Descripción: ${bug.description || bug.body || 'Sin descripción'}
    `.trim();

    const existingContent = existingList.length > 0
      ? `\n\n## Test Cases existentes para este bug\n${existingList.map(tc =>
          `ID: ${tc.id}
Título: ${tc.title}
Descripción: ${tc.description || 'N/A'}
Pasos: ${Array.isArray(tc.steps) ? tc.steps.join(' | ') : tc.steps || 'N/A'}
Resultado esperado: ${tc.expected_result || 'N/A'}
Prioridad: ${tc.priority || 'Normal'}`
        ).join('\n\n')}`
      : '\n\n## Test Cases existentes\nNo hay test cases previos para este bug.';

    const { data: session, error: sessionError } = await supabase
      .from('agent_sessions')
      .insert([{
        bug_id,
        source,
        status: 'generating',
        model: model || OPENROUTER_MODELS[0].id,
      }])
      .select()
      .single();

    if (sessionError) {
      return res.status(500).json({ error: 'Error al crear sesión: ' + sessionError.message });
    }

    const selectedModel = model || OPENROUTER_MODELS[0].id;

    const aiResponse = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: selectedModel,
        max_tokens: 3000,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Genera test cases para el siguiente bug:\n\n${bugContent}${existingContent}` }
        ],
        response_format: { type: 'json_object' }
      },
      {
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': 'https://qa-dashboard.app',
          'Content-Type': 'application/json'
        },
        timeout: 45000
      }
    );

    let reuseIds = [];
    let newTCs = [];
    try {
      const aiContent = aiResponse.data.choices[0].message.content;
      const parsed = JSON.parse(aiContent);
      reuseIds = parsed.reuse || [];
      newTCs = parsed.new || [];
    } catch (parseError) {
      await supabase.from('agent_sessions')
        .update({ status: 'failed' }).eq('id', session.id);
      return res.status(500).json({ error: 'Error al parsear respuesta de AI' });
    }

    if (reuseIds.length === 0 && newTCs.length === 0) {
      await supabase.from('agent_sessions')
        .update({ status: 'failed' }).eq('id', session.id);
      return res.status(500).json({ error: 'AI no generó test cases ni seleccionó existentes' });
    }

    const { data: { user } } = await supabase.auth.getUser(req.headers.authorization.split(' ')[1]);

    const { data: confirmedExisting } = await supabase
      .from('test_cases')
      .select('*')
      .in('id', reuseIds);

    const confirmedIds = new Set((confirmedExisting || []).map(tc => tc.id));
    const validReuse = (reuseIds || []).filter(id => confirmedIds.has(id));
    const usedExistingTCs = (confirmedExisting || []).filter(tc => confirmedIds.has(tc.id));

    let insertedTCs = [];
    if (newTCs.length > 0) {
      const tcRows = newTCs.map(tc => ({
        title: tc.title,
        description: tc.description || '',
        steps: tc.steps || [],
        expected_result: tc.expected_result || '',
        priority: tc.priority || 'Normal',
        module: 'Otros',
        created_by: user.id,
        agent_generated: true,
        bug_id,
        agent_session_id: session.id,
      }));

      const { data: inserted, error: insertError } = await supabase
        .from('test_cases')
        .insert(tcRows)
        .select();

      if (insertError) {
        await supabase.from('agent_sessions')
          .update({ status: 'failed' }).eq('id', session.id);
        return res.status(500).json({ error: 'Error al guardar test cases: ' + insertError.message });
      }
      insertedTCs = inserted || [];
    }

    const totalTCs = validReuse.length + insertedTCs.length;
    let testPlan = null;

    if (totalTCs >= 2) {
      const planName = `QA Agent - ${bug_id}`;
      const planDescription = `Plan generado automáticamente para el bug ${bug_id}: ${bug.title}`;

      const { data: plan, error: planError } = await supabase
        .from('test_plans')
        .insert([{
          name: planName,
          description: planDescription,
          module: 'Otros',
          status: 'draft',
          created_by: user.id,
        }])
        .select()
        .single();

      if (!planError && plan) {
        const allCaseIds = [
          ...validReuse.map((id, i) => ({ test_plan_id: plan.id, test_case_id: id, order_index: i })),
          ...insertedTCs.map((tc, i) => ({ test_plan_id: plan.id, test_case_id: tc.id, order_index: validReuse.length + i })),
        ];

        const { error: linkError } = await supabase
          .from('test_plan_cases')
          .insert(allCaseIds);

        if (!linkError) {
          testPlan = plan;
        }
      }
    }

    await supabase.from('agent_sessions')
      .update({ status: 'reviewing', updated_at: new Date().toISOString() })
      .eq('id', session.id);

    res.json({
      session: { ...session, status: 'reviewing' },
      test_cases: insertedTCs,
      reused_cases: usedExistingTCs,
      test_plan: testPlan,
    });
  } catch (error) {
    console.error('Agent generate error:', error);
    res.status(500).json({ error: error.message });
  }
});

router.patch('/approve/:sessionId', authMiddleware, async (req, res) => {
  try {
    const { sessionId } = req.params;

    const { data: session } = await supabase
      .from('agent_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    const planName = `QA Agent - ${session.bug_id}`;
    const { data: plan } = await supabase
      .from('test_plans')
      .select('id')
      .eq('name', planName)
      .maybeSingle();

    if (plan) {
      await supabase.from('test_plans')
        .update({ status: 'active', updated_at: new Date().toISOString() })
        .eq('id', plan.id);
    }

    const { data, error } = await supabase
      .from('agent_sessions')
      .update({ status: 'approved', updated_at: new Date().toISOString() })
      .eq('id', sessionId)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/status/:sessionId', authMiddleware, async (req, res) => {
  try {
    const { sessionId } = req.params;

    const { data: session, error: sessionError } = await supabase
      .from('agent_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (sessionError) return res.status(404).json({ error: 'Sesión no encontrada' });

    const { data: testCases } = await supabase
      .from('test_cases')
      .select('*')
      .eq('agent_session_id', sessionId)
      .order('created_at', { ascending: true });

    res.json({ session, test_cases: testCases || [] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/config', authMiddleware, async (req, res) => {
  res.json({ models: OPENROUTER_MODELS });
});

module.exports = router;
