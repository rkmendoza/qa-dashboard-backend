const express = require('express');
const router = express.Router();
const { supabase, authMiddleware } = require('../middleware/auth');

// GET /api/testcases
router.get('/', authMiddleware, async (req, res) => {
  const { data, error } = await supabase
    .from('test_cases')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/testcases
router.post('/', authMiddleware, async (req, res) => {
  const { title, description, steps, expected_result, priority, module } = req.body;

  const { data, error } = await supabase
    .from('test_cases')
    .insert([{
      title,
      description,
      steps,
      expected_result,
      priority: priority || 'Normal',
      module,
      created_by: req.user.id
    }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/testcases/:id
router.put('/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { title, description, steps, expected_result, priority, module } = req.body;

  const { data, error } = await supabase
    .from('test_cases')
    .update({ title, description, steps, expected_result, priority, module, updated_at: new Date() })
    .eq('id', id)
    .eq('created_by', req.user.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/testcases/:id
router.delete('/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;

  const { error } = await supabase
    .from('test_cases')
    .delete()
    .eq('id', id)
    .eq('created_by', req.user.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ message: 'Eliminado correctamente' });
});

module.exports = router;