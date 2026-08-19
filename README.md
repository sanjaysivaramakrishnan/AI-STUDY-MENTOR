# 🎓 AI Study Mentor

**Adaptive AI-powered study tool** — Upload a PDF or paste your notes, and your AI mentor generates summaries, key concepts, adaptive quizzes, and answers your questions.

## Architecture

```
PDF / Notes → Text Extraction → Chunking → Embeddings → ChromaDB
                                                           │
                    Student Question → Retrieval → Context → LLM
                                                              │
                                                         AI Study Mentor
                                                          ↓          ↓
                                                       Answer      Quiz
                                                                     ↓
                                                              Student Answer
                                                                     ↓
                                                             Identify Weakness
                                                                     ↓
                                                           Adaptive Questions
```

### Tech Stack
- **Backend**: Python + FastAPI
- **RAG Pipeline**: ChromaDB (vector store) + Gemini Embeddings (`text-embedding-004`)
- **LLM**: Google Gemini 2.5 Flash
- **PDF Parsing**: PyMuPDF
- **Frontend**: Vanilla HTML/CSS/JS (no framework)

## Features

1. **Upload & Ingest** — PDF upload or paste notes → text extraction → chunking → embedding → ChromaDB
2. **AI Summary** — Full-context analysis generates concise summary + key concepts
3. **Adaptive Quiz** — 5 MCQ questions testing understanding, not just recall
4. **Smart Explanations** — Wrong answers get detailed explanations referencing the study material
5. **Follow-up Questions** — AI generates new questions targeting your weak concepts from different angles
6. **Q&A Chat** — Ask any question about the material; RAG retrieves relevant context for accurate answers

## Setup

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Add your Gemini API key to .env
# Get a key at https://aistudio.google.com/apikey
echo GEMINI_API_KEY=your_key_here > .env

# 3. Run the server
python -m uvicorn main:app --reload --port 8000

# 4. Open http://localhost:8000
```

## How the Adaptive Teaching Works

The core differentiator is the **adaptive loop**:

1. Student uploads material → AI generates quiz
2. Student takes quiz → AI identifies weak concepts
3. For wrong answers → RAG retrieves relevant chunks → AI explains the mistake
4. Student requests follow-up → RAG retrieves content about weak areas → AI generates new questions approaching concepts from different angles
5. Repeat until mastery

This creates a personalized learning experience where each student gets questions tailored to their specific misunderstandings.

## Project Structure

```
AI Study Mentor/
├── main.py              # FastAPI server + API routes
├── rag.py               # RAG pipeline (chunking, embedding, retrieval)
├── prompts.py           # LLM prompt templates
├── requirements.txt     # Python dependencies
├── .env                 # API key (not committed)
├── README.md
└── static/
    ├── index.html       # Single-page app
    ├── style.css        # Dark theme styling
    └── app.js           # Frontend state machine + UI logic
```
