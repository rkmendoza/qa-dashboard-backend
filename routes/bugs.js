const express = require('express');
const router = express.Router();
const { supabase, authMiddleware } = require('../middleware/auth');

// GET /api/bugs — trae bugs guardados en Supabase
router.get('/', authMiddleware, async (req, res) => {
  const { data, error } = await supabase
    .from('bugs_cache')
    .select('*')
    .order('synced_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

module.exports = router;