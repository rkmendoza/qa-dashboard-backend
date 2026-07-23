const express = require('express');
const cors = require('cors');
require('dotenv').config();

const bugsRouter = require('./routes/bugs');
const testcasesRouter = require('./routes/testcases');
const documentsRouter = require('./routes/documents');
const jiraRouter = require('./routes/jira');
const azureRouter = require('./routes/azure');
const authRouter = require('./routes/auth');
const agentRouter = require('./routes/agent');
const pnrRouter = require('./routes/pnr');
const flightsRouter = require('./routes/flights');
const ramblaRouter = require('./routes/rambla');

const app = express();

app.use(cors());
app.use(express.json());

// Rutas
app.use('/api/bugs', bugsRouter);
app.use('/api/testcases', testcasesRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/jira', jiraRouter);
app.use('/api/azure', azureRouter);
app.use('/api/auth', authRouter);
app.use('/api/agent', agentRouter);
app.use('/api/pnr', pnrRouter);
app.use('/api/flights', flightsRouter);
app.use('/api/rambla', ramblaRouter);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/azure', azureRouter);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});