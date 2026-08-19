/* ─────────────────────────────────────────────
   app.js — AI Study Mentor frontend logic
   State machine + API calls + UI rendering
   ───────────────────────────────────────────── */

// ── State ─────────────────────────────────────
const state = {
    sessionId: null,
    currentScreen: "upload",
    studyText: "",
    analysis: null,           // { summary, key_concepts, quiz }
    currentQuestion: 0,
    answers: {},              // { questionId: selectedOption }
    results: null,            // { score, total, results, explanations, weak_concepts }
    quiz: null,               // current active quiz (original or follow-up)
    followupRound: 0,
    isFollowup: false,
    selectedFile: null,
};

// ── DOM References ────────────────────────────
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ── Screen Management ─────────────────────────
function showScreen(name) {
    $$(".screen").forEach((s) => s.classList.remove("active"));
    const screen = $(`#screen-${name}`);
    if (screen) screen.classList.add("active");
    state.currentScreen = name;
    updateSteps(name);
}

function updateSteps(screenName) {
    const stepMap = { upload: 1, loading: 1, summary: 2, quiz: 3, results: 4 };
    const current = stepMap[screenName] || 1;

    $$(".step").forEach((step) => {
        const num = parseInt(step.dataset.step);
        step.classList.remove("active", "done");
        if (num < current) step.classList.add("done");
        if (num === current) step.classList.add("active");
    });
}

// ── Toast Notifications ───────────────────────
function showToast(msg, duration = 4000) {
    const toast = $("#toast");
    $("#toast-msg").textContent = msg;
    toast.style.display = "flex";
    setTimeout(() => { toast.style.display = "none"; }, duration);
}

// ── API Helpers ───────────────────────────────
async function api(endpoint, body, isFormData = false) {
    const opts = {
        method: "POST",
        body: isFormData ? body : JSON.stringify(body),
    };
    if (!isFormData) {
        opts.headers = { "Content-Type": "application/json" };
    }

    const res = await fetch(`/api/${endpoint}`, opts);
    if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Request failed" }));
        throw new Error(err.detail || "Something went wrong");
    }
    return res.json();
}

// ── Upload Screen Logic ───────────────────────
function initUpload() {
    const dropZone = $("#drop-zone");
    const fileInput = $("#file-input");
    const tabBtns = $$(".tab-btn");
    const btnAnalyze = $("#btn-analyze");

    // Tab switching
    tabBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
            tabBtns.forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            $$(".tab-content").forEach((c) => c.classList.remove("active"));
            $(`#tab-content-${btn.dataset.tab}`).classList.add("active");
            checkAnalyzeReady();
        });
    });

    // Drop zone
    dropZone.addEventListener("click", () => fileInput.click());

    dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropZone.classList.add("dragover");
    });

    dropZone.addEventListener("dragleave", () => {
        dropZone.classList.remove("dragover");
    });

    dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropZone.classList.remove("dragover");
        const file = e.dataTransfer.files[0];
        if (file && file.type === "application/pdf") {
            selectFile(file);
        } else {
            showToast("Please drop a PDF file");
        }
    });

    fileInput.addEventListener("change", () => {
        if (fileInput.files[0]) selectFile(fileInput.files[0]);
    });

    // Clear file
    $("#btn-clear-file").addEventListener("click", () => {
        state.selectedFile = null;
        fileInput.value = "";
        $("#file-info").style.display = "none";
        checkAnalyzeReady();
    });

    // Text input
    $("#text-input").addEventListener("input", checkAnalyzeReady);

    // Analyze button
    btnAnalyze.addEventListener("click", startAnalysis);
}

function selectFile(file) {
    state.selectedFile = file;
    $("#file-name").textContent = `📄 ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    $("#file-info").style.display = "flex";
    checkAnalyzeReady();
}

function checkAnalyzeReady() {
    const isPdf = $(".tab-btn.active").dataset.tab === "pdf";
    const hasFile = state.selectedFile !== null;
    const hasText = $("#text-input").value.trim().length >= 50;
    $("#btn-analyze").disabled = isPdf ? !hasFile : !hasText;
}

// ── Analysis Flow ─────────────────────────────
async function startAnalysis() {
    const isPdf = $(".tab-btn.active").dataset.tab === "pdf";

    showScreen("loading");
    setPhase("extract", "active");

    try {
        let uploadResult;

        if (isPdf) {
            // Upload PDF
            const formData = new FormData();
            formData.append("file", state.selectedFile);
            uploadResult = await api("upload", formData, true);
        } else {
            // Paste text
            const text = $("#text-input").value.trim();
            uploadResult = await api("paste", { text });
        }

        state.sessionId = uploadResult.session_id;
        setPhase("extract", "done");
        setPhase("chunk", "done");
        setPhase("analyze", "active");

        // Analyze with RAG
        const analysis = await api("analyze", {
            session_id: state.sessionId,
            text: "",  // Backend uses RAG context
        });

        setPhase("analyze", "done");

        state.analysis = analysis;
        state.quiz = analysis.quiz;
        state.isFollowup = false;
        state.followupRound = 0;

        renderSummary();
        showScreen("summary");

    } catch (err) {
        showToast(err.message);
        showScreen("upload");
    }
}

function setPhase(name, status) {
    const phase = $(`#phase-${name}`);
    if (!phase) return;
    phase.classList.remove("active", "done");
    phase.classList.add(status);
    const icon = phase.querySelector(".phase-icon");
    if (status === "done") icon.textContent = "✅";
    else if (status === "active") icon.textContent = "⏳";
}

// ── Summary Screen ────────────────────────────
function renderSummary() {
    const { summary, key_concepts } = state.analysis;

    // Session badge
    $("#session-badge").textContent = `Session: ${state.sessionId}`;

    // Summary text
    const summaryHtml = summary
        .split("\n")
        .filter((p) => p.trim())
        .map((p) => `<p>${p}</p>`)
        .join("");
    $("#summary-text").innerHTML = summaryHtml;

    // Concepts grid
    const conceptsHtml = key_concepts
        .map(
            (c) => `
        <div class="concept-card">
            <h4>${c.name}</h4>
            <p>${c.explanation}</p>
        </div>
    `
        )
        .join("");
    $("#concepts-grid").innerHTML = conceptsHtml;
}

// ── Quiz Screen ───────────────────────────────
function initQuiz() {
    state.currentQuestion = 0;
    state.answers = {};
    renderQuestion();
}

function renderQuestion() {
    const quiz = state.quiz;
    if (!quiz || quiz.length === 0) return;

    const q = quiz[state.currentQuestion];
    const total = quiz.length;
    const idx = state.currentQuestion;

    // Title
    $("#quiz-title").textContent = state.isFollowup
        ? `🔄 Follow-up Round ${state.followupRound}`
        : "📝 Quiz";

    // Progress
    $("#quiz-progress-text").textContent = `Question ${idx + 1} of ${total}`;
    $("#quiz-progress-fill").style.width = `${((idx + 1) / total) * 100}%`;

    // Concept badge
    $("#quiz-concept-badge").textContent = `Concept: ${q.concept}`;

    // Question
    $("#question-text").textContent = q.question;

    // Options
    const letters = ["A", "B", "C", "D"];
    const optionsHtml = q.options
        .map((opt, i) => {
            const selected = state.answers[q.id] === i ? "selected" : "";
            return `
            <button class="option-btn ${selected}" onclick="selectOption(${q.id}, ${i})">
                <span class="option-letter">${letters[i]}</span>
                <span>${opt}</span>
            </button>
        `;
        })
        .join("");
    $("#options-list").innerHTML = optionsHtml;

    // Nav buttons
    $("#btn-prev-q").disabled = idx === 0;
    const isLast = idx === total - 1;
    $("#btn-next-q").style.display = isLast ? "none" : "inline-flex";
    $("#btn-submit-quiz").style.display = isLast ? "inline-flex" : "none";

    // Disable submit if not all questions answered
    const allAnswered = quiz.every((q) => state.answers[q.id] !== undefined);
    $("#btn-submit-quiz").disabled = !allAnswered;
}

// Global function called from onclick
window.selectOption = function (questionId, optionIndex) {
    state.answers[questionId] = optionIndex;
    renderQuestion();
};

// ── Results Screen ────────────────────────────
function renderResults(data) {
    state.results = data;
    const { score, total, results, explanations, weak_concepts } = data;

    // Score circle
    const circle = $("#score-circle");
    circle.className = "score-circle";
    if (score === total) circle.classList.add("perfect");
    else if (score <= Math.floor(total / 2)) circle.classList.add("low");

    $("#score-num").textContent = score;
    $("#score-den").textContent = `/${total}`;

    // Score message
    const pct = (score / total) * 100;
    let msg, sub;
    if (pct === 100) {
        msg = "🎉 Perfect Score!";
        sub = "You've mastered this material. Outstanding!";
    } else if (pct >= 80) {
        msg = "Great job!";
        sub = "Almost there — just a few concepts to revisit.";
    } else if (pct >= 60) {
        msg = "Good effort!";
        sub = "Some areas need attention. Let's work on them together.";
    } else {
        msg = "Keep going!";
        sub = "These concepts need more practice. The follow-up questions will help.";
    }
    $("#score-message").textContent = msg;
    $("#score-subtitle").textContent = sub;

    // Results list
    let listHtml = "";

    // Add encouragement banner for follow-up rounds
    if (state.isFollowup && data.encouragement) {
        listHtml += `<div class="encouragement-banner">${data.encouragement}</div>`;
    }

    for (const r of results) {
        const cls = r.correct ? "correct" : "wrong";
        const badge = r.correct
            ? '<span class="result-badge correct">✓ Correct</span>'
            : '<span class="result-badge wrong">✗ Wrong</span>';

        let answersHtml = "";
        if (!r.correct) {
            answersHtml = `
                <div class="result-answers">
                    <span class="your-answer">Your answer: ${r.options[r.selected_option]}</span><br>
                    <span class="correct-answer">Correct: ${r.options[r.correct_answer]}</span>
                </div>
            `;
        }

        // Explanation for wrong answers
        let expHtml = "";
        const exp = explanations[String(r.question_id)];
        if (exp && !r.correct) {
            expHtml = `
                <div class="explanation-box">
                    <div class="exp-label wrong-label">Why your answer was wrong</div>
                    <p>${exp.why_wrong}</p>
                    <div class="exp-label correct-label">Why the correct answer is right</div>
                    <p>${exp.why_correct}</p>
                    <div class="exp-label tip-label">💡 Tip</div>
                    <p>${exp.tip}</p>
                </div>
            `;
        }

        listHtml += `
            <div class="result-item ${cls}">
                <div class="result-q-header">
                    <span class="result-q-text">${r.question}</span>
                    ${badge}
                </div>
                ${answersHtml}
                ${expHtml}
            </div>
        `;
    }

    $("#results-list").innerHTML = listHtml;

    // Follow-up button
    const btnFollowup = $("#btn-followup");
    if (weak_concepts && weak_concepts.length > 0) {
        btnFollowup.style.display = "inline-flex";
    } else {
        btnFollowup.style.display = "none";
    }
}

// ── Follow-up Flow ────────────────────────────
async function startFollowup() {
    const { results, weak_concepts } = state.results;

    // Gather mistake details
    const mistakes = results
        .filter((r) => !r.correct)
        .map((r) => ({
            question: r.question,
            concept: r.concept,
            student_chose: r.options[r.selected_option],
            correct_was: r.options[r.correct_answer],
        }));

    state.followupRound++;
    showScreen("loading");
    $("#loading-title").textContent = "Generating follow-up questions...";
    $("#loading-status").textContent = "Targeting your weak areas with new questions";
    setPhase("extract", "done");
    setPhase("chunk", "done");
    setPhase("analyze", "active");

    try {
        const data = await api("followup", {
            session_id: state.sessionId,
            mistakes,
            weak_concepts,
            round_number: state.followupRound,
        });

        setPhase("analyze", "done");

        state.quiz = data.quiz;
        state.isFollowup = true;
        state.currentQuestion = 0;
        state.answers = {};

        // Store encouragement for results screen
        state._followupEncouragement = data.encouragement;

        showScreen("quiz");
        renderQuestion();

    } catch (err) {
        showToast(err.message);
        showScreen("results");
    }
}

// ── Q&A Panel ─────────────────────────────────
function initQA() {
    const panel = $("#qa-panel");
    const input = $("#qa-input");
    const btnSend = $("#btn-send-qa");

    // Open/Close
    $("#btn-ask-question").addEventListener("click", () => {
        panel.style.display = "flex";
    });

    $("#btn-close-qa").addEventListener("click", () => {
        panel.style.display = "none";
    });

    // Send question
    async function sendQuestion() {
        const question = input.value.trim();
        if (!question) return;

        // Add user message
        addQAMessage(question, "user");
        input.value = "";
        btnSend.disabled = true;

        try {
            const data = await api("ask", {
                session_id: state.sessionId,
                question,
            });

            // Build AI response
            let html = data.answer.split("\n").filter(p => p.trim()).map(p => `<p>${p}</p>`).join("");

            if (data.related_concepts && data.related_concepts.length > 0) {
                html += `<div class="qa-related">Related: ${data.related_concepts.join(", ")}</div>`;
            }

            if (data.follow_up_suggestion) {
                html += `<div class="qa-suggestion" onclick="suggestFollowup(this)">${data.follow_up_suggestion}</div>`;
            }

            addQAMessage(html, "ai", true);

        } catch (err) {
            addQAMessage(`Sorry, I couldn't answer that: ${err.message}`, "ai", true);
        }

        btnSend.disabled = false;
    }

    btnSend.addEventListener("click", sendQuestion);
    input.addEventListener("keypress", (e) => {
        if (e.key === "Enter") sendQuestion();
    });
}

function addQAMessage(content, role, isHtml = false) {
    const div = document.createElement("div");
    div.className = `qa-msg ${role}`;
    if (isHtml) {
        div.innerHTML = content;
    } else {
        div.textContent = content;
    }
    const container = $("#qa-messages");
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

// Global: click on suggested follow-up question
window.suggestFollowup = function (el) {
    const text = el.textContent;
    $("#qa-input").value = text;
};

// ── Submit Quiz ───────────────────────────────
async function submitQuiz() {
    const quiz = state.quiz;

    // Build answers array
    const answers = quiz.map((q) => ({
        question_id: q.id,
        selected_option: state.answers[q.id],
    }));

    showScreen("loading");
    $("#loading-title").textContent = "Evaluating your answers...";
    $("#loading-status").textContent = "Generating personalized explanations";
    setPhase("extract", "done");
    setPhase("chunk", "done");
    setPhase("analyze", "active");

    try {
        const data = await api("evaluate", {
            session_id: state.sessionId,
            quiz,
            answers,
        });

        setPhase("analyze", "done");

        // Add encouragement if this was a follow-up round
        if (state.isFollowup && state._followupEncouragement) {
            data.encouragement = state._followupEncouragement;
        }

        renderResults(data);
        showScreen("results");

    } catch (err) {
        showToast(err.message);
        showScreen("quiz");
    }
}

// ── Reset / Start Over ───────────────────────
function startOver() {
    // Reset state
    state.sessionId = null;
    state.analysis = null;
    state.quiz = null;
    state.results = null;
    state.answers = {};
    state.currentQuestion = 0;
    state.followupRound = 0;
    state.isFollowup = false;
    state.selectedFile = null;

    // Reset UI
    $("#file-input").value = "";
    $("#file-info").style.display = "none";
    $("#text-input").value = "";
    $("#btn-analyze").disabled = true;
    $("#qa-messages").innerHTML = "";
    $("#qa-panel").style.display = "none";

    // Reset loading phases
    $$(".phase").forEach((p) => {
        p.classList.remove("active", "done");
        p.querySelector(".phase-icon").textContent = "⏳";
    });

    // Reset loading title
    $("#loading-title").textContent = "Analyzing your material...";
    $("#loading-status").textContent = "Extracting text and building knowledge base";

    showScreen("upload");
}

// ── Initialize ────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
    initUpload();
    initQA();

    // Start Quiz button
    $("#btn-start-quiz").addEventListener("click", () => {
        state.quiz = state.analysis.quiz;
        state.isFollowup = false;
        state.currentQuestion = 0;
        state.answers = {};
        showScreen("quiz");
        initQuiz();
    });

    // Quiz navigation
    $("#btn-prev-q").addEventListener("click", () => {
        if (state.currentQuestion > 0) {
            state.currentQuestion--;
            renderQuestion();
        }
    });

    $("#btn-next-q").addEventListener("click", () => {
        if (state.currentQuestion < state.quiz.length - 1) {
            state.currentQuestion++;
            renderQuestion();
        }
    });

    // Submit quiz
    $("#btn-submit-quiz").addEventListener("click", submitQuiz);

    // Follow-up
    $("#btn-followup").addEventListener("click", startFollowup);

    // Back to summary
    $("#btn-back-summary").addEventListener("click", () => {
        showScreen("summary");
    });

    // Start over
    $("#btn-start-over").addEventListener("click", startOver);
});
