const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, authMiddleware } = require('../middleware/auth');

const jiraAuth = {
  username: process.env.JIRA_EMAIL,
  password: process.env.JIRA_API_TOKEN
};

// GET /api/jira/sync — trae bugs de Jira y los guarda en Supabase
router.get('/sync', authMiddleware, async (req, res) => {
  try {
    const response = await axios.get(
      `${process.env.JIRA_BASE_URL}/rest/api/3/search`,
      {
        auth: jiraAuth,
        params: {
          jql: 'issuetype = Bug ORDER BY created DESC',
          maxResults: 50,
          fields: 'summary,status,priority,assignee'
        }
      }
    );

    const bugs = response.data.issues.map(issue => ({
      id: issue.key,
      title: issue.fields.summary,
      status: issue.fields.status?.name || 'Unknown',
      severity: issue.fields.priority?.name || 'Medium',
      assignee: issue.fields.assignee?.displayName || 'Sin asignar',
      url: `${process.env.JIRA_BASE_URL}/browse/${issue.key}`,
      source: 'jira',
      synced_at: new Date().toISOString()
    }));

    // Upsert en Supabase (inserta o actualiza si ya existe)
    const { error } = await supabase
      .from('bugs_cache')
      .upsert(bugs, { onConflict: 'id' });

    if (error) return res.status(500).json({ error: error.message });

    res.json({ synced: bugs.length, bugs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/jira/create — crea un bug en Jira
router.post('/create', authMiddleware, async (req, res) => {
  const { title, description, priority, projectKey } = req.body;

  try {
    const response = await axios.post(
      `${process.env.JIRA_BASE_URL}/rest/api/3/issue`,
      {
        fields: {
          project: { key: projectKey },
          summary: title,
          description: {
            type: 'doc',
            version: 1,
            content: [{
              type: 'paragraph',
              content: [{ type: 'text', text: description || '' }]
            }]
          },
          issuetype: { name: 'Bug' },
          priority: { name: priority || 'Medium' }
        }
      },
      { auth: jiraAuth }
    );

    res.status(201).json({
      key: response.data.key,
      url: `${process.env.JIRA_BASE_URL}/browse/${response.data.key}`
    });
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message });
  }
});

// POST /api/teams/notify — envía mensaje a Teams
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

module.exports = router;