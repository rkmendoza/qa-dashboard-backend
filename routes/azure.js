const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, authMiddleware } = require('../middleware/auth');

const azureAuth = () => ({
    headers: {
        'Authorization': `Basic ${Buffer.from(`:${process.env.AZURE_TOKEN}`).toString('base64')}`,
        'Content-Type': 'application/json'
    }
});

const baseUrl = () =>
    `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}`;

const makeImageUrlsAbsolute = (html) => {
    if (!html) return html
    return html.replace(/(<img[^>]*src\s*=\s*["'])([^"']+)(["'])/gi, (match, prefix, src, suffix) => {
        if (src.startsWith('data:')) return match
        let absoluteSrc = src
        if (src.startsWith('/')) {
            absoluteSrc = `https://dev.azure.com${src}`
        }
        return `${prefix}/api/azure/attachment?url=${encodeURIComponent(absoluteSrc)}${suffix}`
    })
}

// GET /api/azure/sync — trae todos los items del proyecto (sin filtrar por estado) y los guarda en Supabase
//router.get('/sync', authMiddleware, async (req, res) => {

router.get('/sync', async (req, res) => {
  try {
    const project = process.env.AZURE_PROJECT;
    if (!project) {
      return res.status(500).json({ error: 'AZURE_PROJECT no está configurado' });
    }
    const queryResponse = await axios.post(
      `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=7.0`,
      {
        query: `SELECT [System.Id] FROM WorkItems 
                WHERE [System.TeamProject] = '${project.replace(/'/g, "''")}'
                ORDER BY [System.CreatedDate] DESC`
      },
      azureAuth()
    );

    const allIds = queryResponse.data.workItems.map(w => w.id);

    if (allIds.length === 0) {
      return res.json({ synced: 0, items: [] });
    }

    const priorityMap = { 1: '1 - Critical', 2: '2 - High', 3: '3 - Medium', 4: '4 - Low' }
    const fields = [
      'System.Id',
      'System.Title',
      'System.State',
      'System.WorkItemType',
      'Microsoft.VSTS.Common.Severity',
      'Microsoft.VSTS.Common.Priority',
      'System.AssignedTo',
      'System.AreaPath',
      'System.IterationPath'
    ];
    const BATCH_SIZE = 200;
    let allItems = [];

    for (let i = 0; i < allIds.length; i += BATCH_SIZE) {
      const batch = allIds.slice(i, i + BATCH_SIZE);
      const detailResponse = await axios.post(
        `https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitemsbatch?api-version=7.0`,
        { ids: batch, fields },
        azureAuth()
      );

      const items = detailResponse.data.value.map(item => {
        const rawSeverity = item.fields['Microsoft.VSTS.Common.Severity']
        const rawPriority = item.fields['Microsoft.VSTS.Common.Priority']

        let severity = '3 - Medium'
        if (rawSeverity) {
          severity = rawSeverity
        } else if (rawPriority) {
          severity = priorityMap[rawPriority] || '3 - Medium'
        }

        const rawPath = item.fields['System.IterationPath'] || ''
        const sprint = rawPath.split('\\').pop() || 'Sin sprint'

        return {
          id: item.id,
          title: item.fields['System.Title'],
          status: item.fields['System.State'] || 'Unknown',
          severity,
          assignee: item.fields['System.AssignedTo']?.displayName || 'Sin asignar',
          sprint,
          url: `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}/_workitems/edit/${item.id}`,
          source: 'azure',
          synced_at: new Date().toISOString()
        }
      });

      allItems = allItems.concat(items);
    }

    const { error } = await supabase
      .from('bugs_cache')
      .upsert(allItems, { onConflict: 'id' });

    if (error) return res.status(500).json({ error: error.message });

    res.json({ synced: allItems.length, items: allItems });
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message });
  }
});

// POST /api/azure/create
router.post('/create', authMiddleware, async (req, res) => {
  const { title, description, severity, type } = req.body;
  const workItemType = type || 'Bug';

  try {
    const response = await axios.post(
      `${baseUrl()}/_apis/wit/workitems/$${encodeURIComponent(workItemType)}?api-version=7.0`,
      [
        { op: 'add', path: '/fields/System.Title', value: title },
        { op: 'add', path: '/fields/System.Description', value: description || '' },
        { op: 'add', path: '/fields/Microsoft.VSTS.Common.Severity', value: severity || '3 - Medium' }
      ],
      {
        headers: {
          'Authorization': `Basic ${Buffer.from(`:${process.env.AZURE_TOKEN}`).toString('base64')}`,
          'Content-Type': 'application/json-patch+json'
        }
      }
    );

    res.status(201).json({
      id: `ADO-${response.data.id}`,
      url: response.data._links?.html?.href
    });
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message });
  }
});

// POST /api/azure/teams-notify
router.post('/teams-notify', authMiddleware, async (req, res) => {
  const { message } = req.body;

  try {
    await axios.post(process.env.TEAMS_WEBHOOK_URL, {
      text: message || 'Notificación de prueba desde QA Dashboard'
    });

    res.json({ sent: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/azure/detail/:id — trae detalle completo + comentarios
router.get('/detail/:id', async (req, res) => {
  //const rawId = req.params.id.replace('ADO-', '')
  const rawId = req.params.id;

  console.log('rawId ', rawId);

//   try {
//     const [detailRes, commentsRes] = await Promise.all([
//       axios.get(
//         //`https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitems/edit/${rawId}?$expand=all&api-version=7.0`,
//         `https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitems/${rawId}`,
//         azureAuth()
//       ),
//       axios.get(
//         //`https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitems/edit/${rawId}/api-version=7.0-preview.3`,
//         `https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitems/${rawId}`,
//         azureAuth()
//       )
//     ])

    try {
    const [detailRes, commentsRes] = await Promise.all([
      axios.get(
        `https://dev.azure.com/${process.env.AZURE_ORG}/_apis/wit/workitems/${rawId}?$expand=all&api-version=7.0`,
        azureAuth()
      ),
      axios.get(
        `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}/_apis/wit/workitems/${rawId}/comments?api-version=7.0-preview.3`,
        azureAuth()
      )
    ])

    const fields = detailRes.data.fields

    console.log('fields ===> ' , fields);

    res.json({
      id: `ADO-${rawId}`,
      title: fields['System.Title'],
      description: makeImageUrlsAbsolute(fields['System.Description'] || ''),
      reprosteps: makeImageUrlsAbsolute(fields['Microsoft.VSTS.TCM.ReproSteps'] || ''),
      status: fields['System.State'],
      severity: fields['Microsoft.VSTS.Common.Severity'] || '',
      priority: fields['Microsoft.VSTS.Common.Priority'] || '',
      assignee: fields['System.AssignedTo']?.displayName || 'Sin asignar',
      type: fields['System.WorkItemType'],
      iteration: fields['System.IterationPath'] || '',
      area: fields['System.AreaPath'] || '',
      url: `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}/_workitems/edit/${rawId}`,
      comments: commentsRes.data.comments?.map(c => ({
        id: c.id,
        text: makeImageUrlsAbsolute(c.text),
        author: c.createdBy?.displayName || 'Desconocido',
        date: c.createdDate
      })) || []
    })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// PATCH /api/azure/update/:id — cambia estado en ADO
router.patch('/update/:id', async (req, res) => {
  const rawId = req.params.id.replace('ADO-', '')
  const { status } = req.body

  try {
    await axios.patch(
      `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}/_apis/wit/workitems/${rawId}?api-version=7.0`,
      [{ op: 'add', path: '/fields/System.State', value: status }],
      {
        headers: {
          'Authorization': `Basic ${Buffer.from(`:${process.env.AZURE_TOKEN}`).toString('base64')}`,
          'Content-Type': 'application/json-patch+json'
        }
      }
    )

    await supabase
      .from('bugs_cache')
      .update({ status, synced_at: new Date().toISOString() })
      .eq('id', req.params.id)

    res.json({ updated: true })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// POST /api/azure/comment/:id — agrega comentario en ADO
router.post('/comment/:id', async (req, res) => {
  const rawId = req.params.id.replace('ADO-', '')
  const { text } = req.body

  try {
    const response = await axios.post(
      `https://dev.azure.com/${process.env.AZURE_ORG}/${encodeURIComponent(process.env.AZURE_PROJECT)}/_apis/wit/workitems/${rawId}/comments?api-version=7.0-preview.3`,
      { text },
      azureAuth()
    )
    res.json({ id: response.data.id, text: response.data.text })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// GET /api/azure/attachment — proxy para imágenes de ADO
router.get('/attachment', async (req, res) => {
  const { url } = req.query
  if (!url) return res.status(400).json({ error: 'URL requerida' })

  try {
    const response = await axios.get(url, {
      headers: {
        'Authorization': `Basic ${Buffer.from(`:${process.env.AZURE_TOKEN}`).toString('base64')}`
      },
      responseType: 'stream',
      timeout: 10000
    })
    res.set('Content-Type', response.headers['content-type'])
    res.set('Cache-Control', 'public, max-age=3600')
    response.data.pipe(res)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

module.exports = router;