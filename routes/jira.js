const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, authMiddleware } = require('../middleware/auth');

const jiraAuth = {
  username: process.env.JIRA_EMAIL,
  password: process.env.JIRA_API_TOKEN
};

// GET /api/jira/sync — trae todos los items de Jira del proyecto RMBL con paginación
router.get('/sync', authMiddleware, async (req, res) => {
  try {
    let allIssues = []
    let nextPageToken = null

    do {
      const body = {
        jql: 'project = RMBL ORDER BY created DESC',
        maxResults: 100,
        fields: ['summary', 'status', 'priority', 'assignee', 'issuetype']
      }
      if (nextPageToken) body.nextPageToken = nextPageToken

      const response = await axios.post(
        `${process.env.JIRA_BASE_URL}/rest/api/3/search/jql`,
        body,
        { auth: jiraAuth }
      )

      allIssues = allIssues.concat(response.data.issues || [])
      nextPageToken = response.data.nextPageToken || null
    } while (nextPageToken)

    const items = allIssues.map(issue => ({
      id: issue.key,
      title: issue.fields.summary,
      status: issue.fields.status?.name || 'Unknown',
      severity: issue.fields.priority?.name || 'Medium',
      assignee: issue.fields.assignee?.displayName || 'Sin asignar',
      url: `https://www.helpdesk.flylevel.com/jira/browse/${issue.key}`,
      issue_type: issue.fields.issuetype?.name || 'Bug',
      synced_at: new Date().toISOString()
    }));

    const { error } = await supabase
      .from('jira_cache')
      .upsert(items, { onConflict: 'id' });

    if (error) return res.status(500).json({ error: error.message });

    res.json({ synced: items.length, items });
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message });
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


// GET /api/jira/detail/:key — detalle completo + comentarios
router.get('/detail/:key', async (req, res) => {
  try {
    const [issueRes, commentsRes] = await Promise.all([
      axios.get(
        `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${req.params.key}?expand=renderedFields`,
        { auth: jiraAuth }
      ),
      axios.get(
        `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${req.params.key}/comment?expand=renderedBody`,
        { auth: jiraAuth }
      )
    ])

    const fields = issueRes.data.fields
    const rendered = issueRes.data.renderedFields || {}

    const backendUrl = `${req.protocol}://${req.get('host')}`
    const rewriteMedia = html => (html || '').replace(
      /https:\/\/[^\/]+\/rest\/api\/3\/attachment\/content\//g,
      `${backendUrl}/api/jira/attachment/`
    )

    res.json({
      key: issueRes.data.key,
      title: fields.summary || '',
      description: rewriteMedia(rendered.description || ''),
      status: fields.status?.name || '',
      severity: fields.priority?.name || '',
      assignee: fields.assignee?.displayName || 'Sin asignar',
      type: fields.issuetype?.name || '',
      iteration: '',
      area: '',
      url: `https://www.helpdesk.flylevel.com/jira/browse/${issueRes.data.key}`,
      comments: (commentsRes.data.comments || []).reverse().map(c => ({
        id: c.id,
        text: rewriteMedia(c.renderedBody || ''),
        author: c.author?.displayName || 'Desconocido',
        date: c.created
      }))
    })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// PATCH /api/jira/transition/:key — cambia estado en Jira
router.patch('/transition/:key', async (req, res) => {
  const { transitionId } = req.body

  try {
    await axios.post(
      `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${req.params.key}/transitions`,
      { transition: { id: transitionId } },
      { auth: jiraAuth }
    )

    await supabase
      .from('jira_cache')
      .update({ status: req.body.status, synced_at: new Date().toISOString() })
      .eq('id', req.params.key)

    res.json({ updated: true })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// GET /api/jira/transitions/:key — lista transiciones disponibles
router.get('/transitions/:key', async (req, res) => {
  try {
    const response = await axios.get(
      `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${req.params.key}/transitions`,
      { auth: jiraAuth }
    )

    res.json(response.data.transitions || [])
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// POST /api/jira/comment/:key — agrega comentario en Jira
router.post('/comment/:key', async (req, res) => {
  const { text } = req.body

  try {
    const response = await axios.post(
      `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${req.params.key}/comment`,
      {
        body: {
          type: 'doc',
          version: 1,
          content: [{
            type: 'paragraph',
            content: [{ type: 'text', text: text || '' }]
          }]
        }
      },
      { auth: jiraAuth }
    )
    res.json({ id: response.data.id })
  } catch (err) {
    res.status(500).json({ error: err.response?.data || err.message })
  }
})

// GET /api/jira/attachment/:id — proxy para imágenes de adjuntos Jira
router.get('/attachment/:id', async (req, res) => {
  try {
    const response = await axios.get(
      `${process.env.JIRA_BASE_URL}/rest/api/3/attachment/content/${req.params.id}`,
      { auth: jiraAuth, responseType: 'stream' }
    )
    res.set(response.headers['content-type'] ? { 'content-type': response.headers['content-type'] } : {})
    response.data.pipe(res)
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener adjunto' })
  }
})

module.exports = router;