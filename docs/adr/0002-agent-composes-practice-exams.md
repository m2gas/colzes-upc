# The agent composes Practice Exams, not the server

The server only finds and serves Exams (metadata, text, PDFs); the user's own agent composes the Practice Exam. The connected agent is already a language model, so generating server-side would add API keys, costs and prompt maintenance for no gain. Instead the server ships an MCP prompt template that guides the agent (which tools to use, search in Catalan/Spanish/English, cite source Exams). For the same reason the server has no grading or answer-checking tools.
