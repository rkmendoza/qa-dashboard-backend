const express = require('express');
const router = express.Router();
const { supabase } = require('../middleware/auth');

const ALLOWED_DOMAINS = [
  'col.flylevel.com',
  'flylevel.com',
  'airplane.solutions'
];

const getDomain = (email) => email.split('@')[1]?.toLowerCase();

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { email, password, full_name } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email y contraseña requeridos' });
  }

  const domain = getDomain(email);

  if (!ALLOWED_DOMAINS.includes(domain)) {
    return res.status(403).json({
      error: `Dominio no autorizado. Solo se permiten cuentas de: ${ALLOWED_DOMAINS.join(', ')}`
    });
  }

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name }
  });

  if (error) return res.status(500).json({ error: error.message });

  res.status(201).json({ user: data.user });
});

// POST /api/auth/check-domain
router.post('/check-domain', async (req, res) => {
  const { email } = req.body;
  const domain = getDomain(email);
  const allowed = ALLOWED_DOMAINS.includes(domain);
  res.json({ allowed, domain });
});

module.exports = router;