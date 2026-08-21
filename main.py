import os
import json
import uuid

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from dotenv import load_dotenv
import google.generativeai as genai

import fitz  

from prompts import ANALYZE_PROMPT, EVALUATE_PROMPT, FOLLOWUP_PROMPT, QA_PROMPT
from rag import StudyRAG

# environment variables
load_dotenv()

# Gemini — used for embeddings (rag.py) and all LLM generation
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
genai.configure(api_key=GEMINI_API_KEY)


rag = StudyRAG()

# Session storage (in-memory)
sessions = {}

app = FastAPI(title="AI Study Mentor")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
 

class TextInput(BaseModel):
    text: str
    session_id: str | None = None


class EvaluateRequest(BaseModel):
    session_id: str
    quiz: list
    answers: list   

class FollowupRequest(BaseModel):
    session_id: str
    mistakes: list
    weak_concepts: list
    round_number: int = 1


class QuestionInput(BaseModel):
    session_id: str
    question: str


# ── Helper Functions ─────────────────────────

def extract_pdf_text(file_bytes: bytes) -> str:
    """Extract text from PDF bytes using PyMuPDF."""
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    text = ""
    for page in doc:
        text += page.get_text()
    doc.close()
    return text.strip()


def call_gemini_json(prompt: str, temperature: float = 0.7) -> dict:
    """Call Gemini 3.6 Flash and parse JSON response."""
    model = genai.GenerativeModel(
        "gemini-3.6-flash",
        system_instruction="You are an expert educational AI tutor. Always respond with valid JSON.",
    )
    response = model.generate_content(
        prompt,
        generation_config=genai.types.GenerationConfig(
            temperature=temperature,
            response_mime_type="application/json",
        ),
    )
    return json.loads(response.text)


# ── API Routes ───────────────────────────────

@app.post("/api/upload")
async def upload_pdf(file: UploadFile = File(...)):
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Please upload a PDF file")

    contents = await file.read()
    try:
        text = extract_pdf_text(contents)
    except Exception as e:
        raise HTTPException(400, f"Failed to parse PDF: {str(e)}")

    if not text.strip():
        raise HTTPException(400, "No text could be extracted from this PDF")

    # Create session and ingest into RAG
    session_id = str(uuid.uuid4())[:8]
    collection_name = f"study_{session_id}"

    try:
        ingest_result = rag.ingest(collection_name, text)
    except Exception as e:
        raise HTTPException(500, f"Failed to process document: {str(e)}")

    # Store session
    sessions[session_id] = {
        "collection_name": collection_name,
        "text": text[:50000],  # Keep reference copy (capped)
    }

    page_count = len(fitz.open(stream=contents, filetype="pdf"))

    return {
        "session_id": session_id,
        "text_preview": text[:500] + "..." if len(text) > 500 else text,
        "text_length": len(text),
        "pages": page_count,
        "chunks": ingest_result["num_chunks"],
    }


@app.post("/api/paste")
async def paste_text(input: TextInput):
    if len(input.text.strip()) < 50:
        raise HTTPException(400, "Please provide more text (at least 50 characters)")

    session_id = str(uuid.uuid4())[:8]
    collection_name = f"study_{session_id}"

    try:
        ingest_result = rag.ingest(collection_name, input.text)
    except Exception as e:
        raise HTTPException(500, f"Failed to process text: {str(e)}")

    sessions[session_id] = {
        "collection_name": collection_name,
        "text": input.text[:50000],
    }

    return {
        "session_id": session_id,
        "text_preview": input.text[:500] + "..." if len(input.text) > 500 else input.text,
        "text_length": len(input.text),
        "chunks": ingest_result["num_chunks"],
    }


@app.post("/api/analyze")
async def analyze(input: TextInput):
    session_id = input.session_id
    if not session_id or session_id not in sessions:
        raise HTTPException(400, "Invalid session. Please upload material first.")

    session = sessions[session_id]
    collection_name = session["collection_name"]

    # Get full context for comprehensive analysis
    context = rag.get_full_context(collection_name)
    if not context:
        raise HTTPException(400, "No content found. Please re-upload.")

    # Cap context to avoid token limits (though Gemini 3.6 Flash handles 1M)
    context = context[:40000]

    prompt = ANALYZE_PROMPT.format(context=context)

    try:
        result = call_gemini_json(prompt)
        return result
    except Exception as e:
        raise HTTPException(500, f"AI analysis failed: {str(e)}")


@app.post("/api/evaluate")
async def evaluate(request: EvaluateRequest):
    """Score answers programmatically, then use RAG + LLM for explanations."""
    session = sessions.get(request.session_id)
    if not session:
        raise HTTPException(400, "Invalid session.")

    # Programmatic scoring
    results = []
    weak_concepts = []
    score = 0

    for answer in request.answers:
        q_id = answer["question_id"]
        selected = answer["selected_option"]
        question = next((q for q in request.quiz if q["id"] == q_id), None)
        if not question:
            continue

        is_correct = selected == question["correct_answer"]
        if is_correct:
            score += 1
        else:
            weak_concepts.append(question.get("concept", "Unknown"))

        results.append({
            "question_id": q_id,
            "question": question["question"],
            "correct": is_correct,
            "selected_option": selected,
            "correct_answer": question["correct_answer"],
            "options": question["options"],
            "concept": question.get("concept", "Unknown"),
        })

    # For wrong answers: retrieve relevant context and generate explanations
    wrong_answers = [r for r in results if not r["correct"]]
    explanations = {}

    if wrong_answers:
        # RAG retrieval: find chunks related to the weak concepts
        concept_query = " ".join(set(weak_concepts))
        context = rag.get_context(
            session["collection_name"], concept_query, n_results=5
        )

        prompt = EVALUATE_PROMPT.format(
            context=context,
            wrong_answers=json.dumps(wrong_answers, indent=2),
        )

        try:
            llm_result = call_gemini_json(prompt, temperature=0.5)
            explanations = llm_result.get("explanations", {})
        except Exception:
            explanations = {}

    return {
        "score": score,
        "total": len(request.quiz),
        "results": results,
        "explanations": explanations,
        "weak_concepts": list(set(weak_concepts)),
    }


@app.post("/api/followup")
async def followup(request: FollowupRequest):
    """RAG-powered adaptive follow-up: retrieve weak-area content, generate new questions."""
    session = sessions.get(request.session_id)
    if not session:
        raise HTTPException(400, "Invalid session.")

    # RAG retrieval: focus on weak concepts
    concept_query = " ".join(request.weak_concepts)
    context = rag.get_context(
        session["collection_name"], concept_query, n_results=6
    )

    prompt = FOLLOWUP_PROMPT.format(
        context=context,
        weak_concepts=json.dumps(request.weak_concepts),
        mistakes=json.dumps(request.mistakes, indent=2),
        round_number=request.round_number,
    )

    try:
        result = call_gemini_json(prompt)
        return result
    except Exception as e:
        raise HTTPException(500, f"Follow-up generation failed: {str(e)}")


@app.post("/api/ask")
async def ask_question(input: QuestionInput):
    """Student Q&A: retrieve relevant chunks, generate answer."""
    session = sessions.get(input.session_id)
    if not session:
        raise HTTPException(400, "Invalid session.")

    # RAG retrieval: find chunks relevant to the question
    context = rag.get_context(
        session["collection_name"], input.question, n_results=5
    )

    prompt = QA_PROMPT.format(
        context=context,
        question=input.question,
    )

    try:
        result = call_gemini_json(prompt, temperature=0.5)
        return result
    except Exception as e:
        raise HTTPException(500, f"Failed to answer question: {str(e)}")


# ── Serve Frontend ───────────────────────────

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

@app.get("/")
async def serve_index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))

if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
