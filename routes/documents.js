const express = require('express');
const router = express.Router();
const { supabase, authMiddleware } = require('../middleware/auth');

// GET /api/documents
router.get('/', authMiddleware, async (req, res) => {
  const { data, error } = await supabase
    .from('documents')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/documents
router.post('/', authMiddleware, async (req, res) => {
  const { title, content } = req.body;

  const { data, error } = await supabase
    .from('documents')
    .insert([{ title, content, created_by: req.user.id }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/documents/:id
router.put('/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { title, content } = req.body;

  const { data, error } = await supabase
    .from('documents')
    .update({ title, content, updated_at: new Date() })
    .eq('id', id)
    .eq('created_by', req.user.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

module.exports = router;