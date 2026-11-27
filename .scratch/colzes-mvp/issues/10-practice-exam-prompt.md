# 10: Practice-exam prompt

**What to build:** An MCP prompt, "practice exam", that the student picks in their agent with Subject, topics, length and whether to include solutions. It tells the agent how to use Colzes' tools to gather source Exams, to search in Catalan, Spanish and English, to compose the Practice Exam itself (ADR 0002), and to cite which Exams each question came from.

**Blocked by:** 03, 05

**Status:** ready-for-agent

- [ ] Prompt registered with arguments: Subject, topics, length, solutions yes/no.
- [ ] Rendered prompt references the actual tool names and the citation requirement.
- [ ] Tested by fetching the prompt through the MCP client.
