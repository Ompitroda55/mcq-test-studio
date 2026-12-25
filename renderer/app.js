(function () {
  'use strict';

  const {
    OPTION_KEYS,
    parseMcqCsv,
    parseSelectionRange,
    shuffleArray,
    isAnswerCorrect,
    evaluateTest,
    formatScore,
    buildResultsCsv
  } = window.MCQCore;

  const isElectron = Boolean(window.electronAPI);

  const TEMPLATE_CSV = [
    'Question,option a,option b,option c,option d,correct options',
    'Which planet is known as the Red Planet?,Venus,Mars,Jupiter,Saturn,B',
    'What is the chemical symbol for Gold?,Ag,Gd,Au,Fe,C',
    'Which of the following are prime numbers?,2,4,5,9,"A, C"'
  ].join('\n');

  // ==================== STATE ====================
  const state = {
    // Loaded CSV bank
    fileName: '',
    allQuestions: [],
    warnings: [],

    // Setup configuration
    selectMode: 'all', // 'all' | 'random-n' | 'custom'
    randomCount: 10,
    customSelectedIds: new Set(),
    shuffleQuestions: false,
    shuffleOptions: false,

    timerMode: 'total', // 'total' | 'per-question' | 'none'
    totalMinutes: 15,
    totalSeconds: 0,
    perQuestionSec: 30,
    autoAdvance: true,

    feedbackMode: 'end', // 'end' | 'instant'

    marking: {
      correctMarks: 4,
      negativeMarks: 1,
      unansweredMarks: 0
    },

    // Active test session
    sessionQuestions: [],
    currentIndex: 0,
    userAnswers: {}, // index -> string[]
    revealed: {}, // index -> boolean (instant mode)
    flagged: new Set(),
    timeSpent: {}, // index -> seconds
    timerInterval: null,
    totalTimeRemaining: 0,
    questionTimeRemaining: 0,
    totalElapsedSeconds: 0,
    testStartedAt: null,
    testActive: false,

    // Results
    lastEvaluation: null,
    reviewFilter: 'all',
    lastConfigQuestions: []
  };

  // ==================== DOM HELPERS ====================
  const $ = (id) => document.getElementById(id);

  function showView(viewId) {
    ['setupView', 'testView', 'resultsView'].forEach((id) => {
      $(id).classList.toggle('hidden', id !== viewId);
    });
    const inTest = viewId === 'testView';
    $('testHeaderCenter').classList.toggle('hidden', !inTest);
    $('finishTestHeaderBtn').classList.toggle('hidden', !inTest);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function formatTime(totalSec) {
    const sec = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(rem)}`;
    return `${pad(mins)}:${pad(rem)}`;
  }

  function formatSigned(val) {
    const n = Number(val) || 0;
    if (n > 0) return `+${formatScore(n)}`;
    if (n < 0) return `−${formatScore(Math.abs(n))}`;
    return '0';
  }

  function showBanner(msg, type = 'info') {
    const el = $('csvStatusBanner');
    el.className = `banner banner-${type}`;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function hideBanner() {
    $('csvStatusBanner').classList.add('hidden');
  }

  // ==================== THEME ====================
  function initTheme() {
    const saved = localStorage.getItem('mcq_theme');
    const prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);

    $('themeToggleBtn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      localStorage.setItem('mcq_theme', next);
    });
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const isDark = theme === 'dark';
    $('themeIconMoon').classList.toggle('hidden', isDark);
    $('themeIconSun').classList.toggle('hidden', !isDark);
  }

  // ==================== CSV LOADING ====================
  function handleCsvLoaded(name, content) {
    const result = parseMcqCsv(content);
    if (result.errors.length > 0) {
      showBanner(result.errors.join(' '), 'error');
      return;
    }

    state.fileName = name || 'questions.csv';
    state.allQuestions = result.questions;
    state.warnings = result.warnings;
    state.customSelectedIds = new Set(result.questions.map((q) => q.id));
    state.randomCount = Math.min(10, result.questions.length);

    $('uploadTitle').textContent = `Loaded: ${state.fileName}`;
    $('topbarSubtitle').textContent = state.fileName;

    if (result.warnings.length > 0) {
      showBanner(
        `Loaded ${result.questions.length} questions (${result.warnings.length} row${result.warnings.length === 1 ? '' : 's'} skipped).`,
        'warn'
      );
    } else {
      showBanner(`Successfully loaded ${result.questions.length} questions from ${state.fileName}.`, 'success');
    }

    // Update file summary bar
    $('loadedFileName').textContent = state.fileName;
    $('loadedTotalCount').textContent = String(result.questions.length);
    $('allModeTotal').textContent = String(result.questions.length);

    const multiCount = result.questions.filter((q) => q.isMultiSelect).length;
    $('multiSelectStat').classList.toggle('hidden', multiCount === 0);
    $('loadedMultiCount').textContent = String(multiCount);

    $('warningStat').classList.toggle('hidden', result.warnings.length === 0);
    $('loadedWarningCount').textContent = String(result.warnings.length);
    $('toggleWarningsBtn').classList.toggle('hidden', result.warnings.length === 0);
    $('warningsDrawer').classList.add('hidden');
    if (result.warnings.length > 0) {
      $('warningsDrawer').innerHTML = '';
      const ul = document.createElement('ul');
      result.warnings.forEach((w) => {
        const li = document.createElement('li');
        li.textContent = w;
        ul.appendChild(li);
      });
      $('warningsDrawer').appendChild(ul);
    }

    $('randomCountInput').max = String(result.questions.length);
    $('randomCountInput').value = String(state.randomCount);
    $('randomCountMax').textContent = `/ ${result.questions.length}`;

    $('configWorkspace').classList.remove('hidden');
    renderQuestionPicker();
    updateSetupSummary();
  }

  async function openCsvFile() {
    if (isElectron) {
      const res = await window.electronAPI.openCsvDialog();
      if (!res) return;
      if (res.error) {
        showBanner(res.error, 'error');
        return;
      }
      handleCsvLoaded(res.name, res.content);
    } else {
      $('browserFileInput').value = '';
      $('browserFileInput').click();
    }
  }

  async function loadSample() {
    if (isElectron) {
      const res = await window.electronAPI.loadSampleCsv();
      if (res && !res.error) {
        handleCsvLoaded(res.name, res.content);
        return;
      }
    }
    // Browser / fallback sample
    try {
      const resp = await fetch('../sample/sample_questions.csv');
      if (resp.ok) {
        const text = await resp.text();
        handleCsvLoaded('sample_questions.csv', text);
        return;
      }
    } catch (_err) {
      // Fallback inline sample below
    }
    const inlineSample = [
      'Question,option a,option b,option c,option d,correct options',
      'Which data structure uses the Last-In First-Out (LIFO) principle?,Queue,Stack,Binary Heap,Linked List,B',
      'What is the time complexity of binary search on a sorted array of n elements?,O(n),O(n log n),O(log n),O(1),C',
      'Which HTTP status code indicates that a resource was successfully created?,200 OK,201 Created,204 No Content,301 Moved Permanently,B',
      'Which planet in our solar system has the most prominent ring system?,Jupiter,Saturn,Uranus,Neptune,B',
      'Which of the following are prime numbers?,2,9,11,15,"A, C"',
      'What does the acronym CSS stand for?,Computer Style Sheets,Creative Style System,Cascading Style Sheets,Colorful Style Syntax,C',
      'Which gas makes up approximately 78% of Earth’s atmosphere?,Oxygen,Carbon Dioxide,Nitrogen,Argon,C',
      'In Git, which command creates a new branch and switches to it immediately?,git branch -d,git checkout -b,git merge,git stash pop,B',
      'Which unit is used to measure electrical resistance?,Volt,Ampere,Ohm,Watt,C',
      'Which of these languages are statically typed?,Python,Java,TypeScript,JavaScript,"B, C"'
    ].join('\n');
    handleCsvLoaded('sample_questions.csv', inlineSample);
  }

  async function saveCsvFile(defaultName, content) {
    if (isElectron) {
      const res = await window.electronAPI.saveCsvDialog(defaultName, content);
      if (res && res.error) {
        showBanner(res.error, 'error');
      }
      return;
    }
    // Browser blob download fallback
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ==================== SETUP: PICKER & SUMMARY ====================
  function renderQuestionPicker() {
    const query = ($('pickerSearchInput').value || '').trim().toLowerCase();
    const listEl = $('questionPickerList');
    listEl.innerHTML = '';

    const filtered = state.allQuestions.filter((q) => {
      if (!query) return true;
      return (
        q.question.toLowerCase().includes(query) ||
        String(q.id).includes(query) ||
        Object.values(q.options).some((o) => o.toLowerCase().includes(query))
      );
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = 'No questions match your search.';
      listEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    filtered.forEach((q) => {
      const row = document.createElement('label');
      row.className = 'picker-item';
      row.setAttribute('role', 'listitem');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.customSelectedIds.has(q.id);
      cb.addEventListener('change', () => {
        if (cb.checked) state.customSelectedIds.add(q.id);
        else state.customSelectedIds.delete(q.id);
        updateSetupSummary();
      });

      const num = document.createElement('span');
      num.className = 'picker-num';
      num.textContent = `#${q.id}`;

      const text = document.createElement('span');
      text.className = 'picker-text';
      text.textContent = q.question;

      row.appendChild(cb);
      row.appendChild(num);
      row.appendChild(text);
      frag.appendChild(row);
    });

    listEl.appendChild(frag);
  }

  function getSelectedQuestionCount() {
    const total = state.allQuestions.length;
    if (total === 0) return 0;
    if (state.selectMode === 'all') return total;
    if (state.selectMode === 'random-n') {
      return Math.max(0, Math.min(total, Math.floor(Number(state.randomCount) || 0)));
    }
    return state.customSelectedIds.size;
  }

  function readMarkingFromInputs() {
    const correctMarks = Math.max(0, Number($('correctMarksInput').value) || 0);
    const negativeMarks = Math.abs(Number($('negativeMarksInput').value) || 0);
    const unansweredMarks = Number($('unansweredMarksInput').value) || 0;
    state.marking = { correctMarks, negativeMarks, unansweredMarks };
    return state.marking;
  }

  function updateSetupSummary() {
    const count = getSelectedQuestionCount();
    const m = readMarkingFromInputs();
    const maxScore = count * m.correctMarks;

    $('selectedCountBadge').textContent = `${count} selected`;

    const negText = m.negativeMarks > 0 ? `−${formatScore(m.negativeMarks)}` : '0';
    const unansText = formatSigned(m.unansweredMarks);
    $('markingFormulaPreview').textContent = `+${formatScore(m.correctMarks)} / ${negText} / ${unansText}`;

    $('maxScoreHint').innerHTML = `Maximum possible score: <strong>${formatScore(maxScore)}</strong> marks`;

    const perQSec = Math.max(5, Math.floor(Number($('perQuestionSecInput').value) || 30));
    const estTotal = count * perQSec;
    $('perQEstimateHint').textContent = `Estimated total for ${count} question${count === 1 ? '' : 's'}: ${formatTime(estTotal)}`;

    let timerDesc = 'Untimed';
    if (state.timerMode === 'total') {
      const totalSec =
        Math.max(0, Math.floor(Number($('totalMinutesInput').value) || 0)) * 60 +
        Math.max(0, Math.floor(Number($('totalSecondsInput').value) || 0));
      timerDesc = `${formatTime(totalSec)} total`;
    } else if (state.timerMode === 'per-question') {
      timerDesc = `${perQSec}s / question`;
    }

    const modeDesc = state.feedbackMode === 'instant' ? 'Instant answers' : 'Answers at end';
    $('setupSummaryText').textContent =
      `${count} question${count === 1 ? '' : 's'} · ${timerDesc} · ${modeDesc} · Max ${formatScore(maxScore)} marks`;

    $('startTestBtn').disabled = count === 0;
  }

  function buildQuestionSetFromConfig() {
    let pool = [];
    if (state.selectMode === 'all') {
      pool = state.allQuestions.slice();
    } else if (state.selectMode === 'random-n') {
      const n = getSelectedQuestionCount();
      pool = shuffleArray(state.allQuestions).slice(0, n);
    } else {
      pool = state.allQuestions.filter((q) => state.customSelectedIds.has(q.id));
    }

    if (state.shuffleQuestions) {
      pool = shuffleArray(pool);
    }

    return prepareSessionQuestions(pool, state.shuffleOptions);
  }

  function prepareSessionQuestions(rawQuestions, shuffleOpts) {
    return rawQuestions.map((q) => {
      if (!shuffleOpts) {
        return {
          ...q,
          options: { ...q.options },
          correctOptions: q.correctOptions.slice()
        };
      }

      // Shuffle option entries while keeping track of which original keys were correct
      const entries = OPTION_KEYS.map((key) => ({
        origKey: key,
        text: q.options[key],
        isCorrect: q.correctOptions.includes(key)
      }));
      const shuffled = shuffleArray(entries);
      const newOptions = {};
      const newCorrect = [];

      OPTION_KEYS.forEach((newKey, idx) => {
        newOptions[newKey] = shuffled[idx].text;
        if (shuffled[idx].isCorrect) {
          newCorrect.push(newKey);
        }
      });

      return {
        ...q,
        options: newOptions,
        correctOptions: newCorrect
      };
    });
  }

  // ==================== TEST RUNNER ====================
  function startTest(overrideQuestions) {
    state.totalMinutes = Math.max(0, Math.floor(Number($('totalMinutesInput').value) || 0));
    state.totalSeconds = Math.max(0, Math.min(59, Math.floor(Number($('totalSecondsInput').value) || 0)));
    state.perQuestionSec = Math.max(5, Math.floor(Number($('perQuestionSecInput').value) || 30));
    state.autoAdvance = $('autoAdvanceToggle').checked;
    state.shuffleQuestions = $('shuffleQuestionsToggle').checked;
    state.shuffleOptions = $('shuffleOptionsToggle').checked;
    readMarkingFromInputs();

    const sessionQs = overrideQuestions
      ? prepareSessionQuestions(
          state.shuffleQuestions ? shuffleArray(overrideQuestions) : overrideQuestions,
          state.shuffleOptions
        )
      : buildQuestionSetFromConfig();

    if (sessionQs.length === 0) {
      showBanner('Please select at least 1 question before starting the test.', 'error');
      return;
    }

    if (state.timerMode === 'total') {
      const totalSec = state.totalMinutes * 60 + state.totalSeconds;
      if (totalSec <= 0) {
        showBanner('Please set a total test duration greater than 0 seconds.', 'error');
        return;
      }
      state.totalTimeRemaining = totalSec;
    } else if (state.timerMode === 'per-question') {
      state.questionTimeRemaining = state.perQuestionSec;
    }

    hideBanner();
    state.lastConfigQuestions = overrideQuestions
      ? overrideQuestions.slice()
      : sessionQs.map((q) => state.allQuestions.find((orig) => orig.id === q.id) || q);

    state.sessionQuestions = sessionQs;
    state.currentIndex = 0;
    state.userAnswers = {};
    state.revealed = {};
    state.flagged = new Set();
    state.timeSpent = {};
    state.totalElapsedSeconds = 0;
    state.testStartedAt = Date.now();
    state.testActive = true;

    const isInstant = state.feedbackMode === 'instant';
    $('legendCorrectWrap').classList.toggle('hidden', !isInstant);
    $('legendWrongWrap').classList.toggle('hidden', !isInstant);

    showView('testView');
    renderCurrentQuestion();
    renderPalette();
    startTimer();
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();

    state.timerInterval = setInterval(() => {
      if (!state.testActive) return;

      state.totalElapsedSeconds += 1;
      state.timeSpent[state.currentIndex] = (state.timeSpent[state.currentIndex] || 0) + 1;

      if (state.timerMode === 'total') {
        state.totalTimeRemaining -= 1;
        updateTimerDisplay();
        if (state.totalTimeRemaining <= 0) {
          stopTimer();
          finishTest(true);
        }
      } else if (state.timerMode === 'per-question') {
        state.questionTimeRemaining -= 1;
        updateTimerDisplay();
        if (state.questionTimeRemaining <= 0) {
          if (state.autoAdvance) {
            if (state.currentIndex < state.sessionQuestions.length - 1) {
              goToQuestion(state.currentIndex + 1);
            } else {
              stopTimer();
              finishTest(true);
            }
          }
        }
      } else {
        updateTimerDisplay();
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const pill = $('timerPill');
    pill.classList.remove('timer-warn', 'timer-danger');

    if (state.timerMode === 'total') {
      const totalInitial = Math.max(1, state.totalMinutes * 60 + state.totalSeconds);
      const ratio = state.totalTimeRemaining / totalInitial;
      $('timerLabel').textContent = 'Total Left';
      $('timerDisplay').textContent = formatTime(state.totalTimeRemaining);
      if (ratio <= 0.1 || state.totalTimeRemaining <= 30) pill.classList.add('timer-danger');
      else if (ratio <= 0.25) pill.classList.add('timer-warn');
    } else if (state.timerMode === 'per-question') {
      const ratio = state.questionTimeRemaining / Math.max(1, state.perQuestionSec);
      $('timerLabel').textContent = 'Question Time';
      $('timerDisplay').textContent = formatTime(state.questionTimeRemaining);
      if (ratio <= 0.2 || state.questionTimeRemaining <= 5) pill.classList.add('timer-danger');
      else if (ratio <= 0.4) pill.classList.add('timer-warn');
    } else {
      $('timerLabel').textContent = 'Elapsed';
      $('timerDisplay').textContent = formatTime(state.totalElapsedSeconds);
    }
  }

  function renderCurrentQuestion() {
    const q = state.sessionQuestions[state.currentIndex];
    const total = state.sessionQuestions.length;
    const selected = state.userAnswers[state.currentIndex] || [];
    const isRevealed = Boolean(state.revealed[state.currentIndex]);
    const isInstant = state.feedbackMode === 'instant';

    $('qCurrentNum').textContent = String(state.currentIndex + 1);
    $('qTotalNum').textContent = String(total);
    $('testProgressFill').style.width = `${((state.currentIndex + 1) / total) * 100}%`;

    $('qTypeBadge').classList.toggle('hidden', !q.isMultiSelect);
    const negText = state.marking.negativeMarks > 0 ? `−${formatScore(state.marking.negativeMarks)}` : '0';
    $('qMarkingBadge').textContent = `+${formatScore(state.marking.correctMarks)} / ${negText}`;

    const isFlagged = state.flagged.has(state.currentIndex);
    $('qFlaggedBadge').classList.toggle('hidden', !isFlagged);
    $('flagQBtn').classList.toggle('is-flagged', isFlagged);
    $('flagQBtn').textContent = isFlagged ? 'Flagged' : 'Flag';

    $('qPrompt').textContent = q.question;

    // Render options
    const container = $('optionsContainer');
    container.innerHTML = '';

    OPTION_KEYS.forEach((key) => {
      const optText = q.options[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
      btn.dataset.optionKey = key;

      const isSelected = selected.includes(key);
      const isCorrectKey = q.correctOptions.includes(key);

      if (isRevealed) {
        btn.disabled = true;
        if (isCorrectKey) {
          btn.classList.add('is-correct');
        } else if (isSelected && !isCorrectKey) {
          btn.classList.add('is-wrong');
        }
      } else if (isSelected) {
        btn.classList.add('selected');
      }

      const keyBadge = document.createElement('span');
      keyBadge.className = 'option-key';
      keyBadge.textContent = key;

      const textEl = document.createElement('span');
      textEl.className = 'option-text';
      textEl.textContent = optText || '(empty option)';

      btn.appendChild(keyBadge);
      btn.appendChild(textEl);

      if (isRevealed) {
        if (isCorrectKey) {
          const tag = document.createElement('span');
          tag.className = 'option-status-tag';
          tag.textContent = isSelected ? 'Correct · Your choice' : 'Correct answer';
          btn.appendChild(tag);
        } else if (isSelected) {
          const tag = document.createElement('span');
          tag.className = 'option-status-tag';
          tag.textContent = 'Your choice';
          btn.appendChild(tag);
        }
      }

      btn.addEventListener('click', () => handleOptionClick(key));
      container.appendChild(btn);
    });

    // Instant feedback banner
    const fbBox = $('instantFeedbackBox');
    if (isInstant && isRevealed) {
      const correct = isAnswerCorrect(selected, q.correctOptions);
      fbBox.className = `instant-feedback ${correct ? 'correct' : 'incorrect'}`;
      fbBox.innerHTML = '';

      const left = document.createElement('div');
      if (correct) {
        left.innerHTML = `<strong>Correct!</strong> Answer: ${q.correctOptions.join(', ')}`;
      } else {
        left.innerHTML = `<strong>Incorrect.</strong> Correct answer: ${q.correctOptions.join(', ')}`;
      }

      const right = document.createElement('span');
      right.className = 'feedback-delta';
      const delta = correct ? state.marking.correctMarks : -Math.abs(state.marking.negativeMarks);
      right.textContent = `${formatSigned(delta)} marks`;

      fbBox.appendChild(left);
      fbBox.appendChild(right);
      fbBox.classList.remove('hidden');
    } else {
      fbBox.classList.add('hidden');
    }

    // Navigation buttons
    $('prevQBtn').disabled = state.currentIndex === 0;
    const isLast = state.currentIndex === total - 1;
    $('nextQBtn').classList.toggle('hidden', isLast);
    $('submitTestBtn').classList.toggle('hidden', !isLast);

    const showCheck = isInstant && q.isMultiSelect && !isRevealed && selected.length > 0;
    $('checkAnswerBtn').classList.toggle('hidden', !showCheck);
    $('clearResponseBtn').disabled = isRevealed || selected.length === 0;

    renderPalette();
  }

  function handleOptionClick(key) {
    if (!state.testActive) return;
    if (state.revealed[state.currentIndex]) return;

    const q = state.sessionQuestions[state.currentIndex];
    const current = Array.isArray(state.userAnswers[state.currentIndex])
      ? state.userAnswers[state.currentIndex].slice()
      : [];

    if (q.isMultiSelect) {
      const idx = current.indexOf(key);
      if (idx >= 0) current.splice(idx, 1);
      else current.push(key);
      state.userAnswers[state.currentIndex] = current;
    } else {
      state.userAnswers[state.currentIndex] = [key];
      if (state.feedbackMode === 'instant') {
        state.revealed[state.currentIndex] = true;
      }
    }

    renderCurrentQuestion();
  }

  function revealCurrentAnswer() {
    if (state.feedbackMode !== 'instant') return;
    const selected = state.userAnswers[state.currentIndex] || [];
    if (selected.length === 0) return;
    state.revealed[state.currentIndex] = true;
    renderCurrentQuestion();
  }

  function clearCurrentResponse() {
    if (state.revealed[state.currentIndex]) return;
    delete state.userAnswers[state.currentIndex];
    renderCurrentQuestion();
  }

  function toggleCurrentFlag() {
    if (state.flagged.has(state.currentIndex)) {
      state.flagged.delete(state.currentIndex);
    } else {
      state.flagged.add(state.currentIndex);
    }
    renderCurrentQuestion();
  }

  function goToQuestion(idx) {
    if (idx < 0 || idx >= state.sessionQuestions.length) return;
    state.currentIndex = idx;
    if (state.timerMode === 'per-question') {
      state.questionTimeRemaining = state.perQuestionSec;
      updateTimerDisplay();
    }
    renderCurrentQuestion();
  }

  function renderPalette() {
    const grid = $('questionPalette');
    grid.innerHTML = '';

    let answeredCount = 0;
    const isInstant = state.feedbackMode === 'instant';

    state.sessionQuestions.forEach((q, idx) => {
      const ans = state.userAnswers[idx];
      const hasAns = Array.isArray(ans) && ans.length > 0;
      if (hasAns) answeredCount++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pal-btn';
      btn.textContent = String(idx + 1);
      btn.setAttribute('aria-label', `Go to question ${idx + 1}`);

      if (idx === state.currentIndex) btn.classList.add('current');
      if (state.flagged.has(idx)) btn.classList.add('flagged');

      if (isInstant && state.revealed[idx]) {
        const correct = isAnswerCorrect(ans, q.correctOptions);
        btn.classList.add(correct ? 'rev-correct' : 'rev-wrong');
      } else if (hasAns) {
        btn.classList.add('answered');
      }

      btn.addEventListener('click', () => goToQuestion(idx));
      grid.appendChild(btn);
    });

    $('paletteStats').textContent = `${answeredCount} / ${state.sessionQuestions.length} answered`;
  }

  // ==================== SUBMIT & MODAL ====================
  function requestSubmitTest() {
    const total = state.sessionQuestions.length;
    let answered = 0;
    for (let i = 0; i < total; i++) {
      if (Array.isArray(state.userAnswers[i]) && state.userAnswers[i].length > 0) {
        answered++;
      }
    }
    const unanswered = total - answered;
    const flagged = state.flagged.size;

    $('confirmModalMessage').textContent =
      unanswered > 0
        ? `You still have ${unanswered} unanswered question${unanswered === 1 ? '' : 's'}. Are you sure you want to submit now?`
        : 'All questions have been answered. Submit to see your final marks and review.';

    $('confirmModalStats').innerHTML = `
      <div class="modal-stat-pill"><strong>${answered}</strong><span>Answered</span></div>
      <div class="modal-stat-pill"><strong>${unanswered}</strong><span>Unanswered</span></div>
      <div class="modal-stat-pill"><strong>${flagged}</strong><span>Flagged</span></div>
    `;

    $('confirmModal').classList.remove('hidden');
  }

  function closeConfirmModal() {
    $('confirmModal').classList.add('hidden');
  }

  function finishTest(autoSubmitted = false) {
    closeConfirmModal();
    stopTimer();
    state.testActive = false;

    const evaluation = evaluateTest(
      state.sessionQuestions,
      state.userAnswers,
      state.marking,
      state.timeSpent
    );
    state.lastEvaluation = evaluation;
    state.reviewFilter = 'all';

    renderResults(evaluation, autoSubmitted);
    showView('resultsView');
  }

  // ==================== RESULTS VIEW ====================
  function renderResults(ev, autoSubmitted) {
    const subParts = [
      `${ev.totalQuestions} questions`,
      `Completed in ${formatTime(state.totalElapsedSeconds)}`
    ];
    if (autoSubmitted) subParts.push('Auto-submitted when timer ended');
    $('resultsSubtitle').textContent = subParts.join(' · ');

    $('resultScore').textContent = formatScore(ev.score);
    $('resultMaxScore').textContent = formatScore(ev.maxScore);
    $('resultPercent').textContent = `${Math.round(ev.rawPercentage)}%`;

    const negText = state.marking.negativeMarks > 0 ? `−${formatScore(state.marking.negativeMarks)}` : '0';
    $('resultFormulaNote').textContent =
      `+${formatScore(state.marking.correctMarks)} / ${negText} / ${formatSigned(state.marking.unansweredMarks)}`;

    $('resCorrectCount').textContent = String(ev.correctCount);
    $('resEarnedMarks').textContent = formatSigned(ev.totalEarned);

    $('resWrongCount').textContent = String(ev.incorrectCount);
    $('resDeductedMarks').textContent = ev.totalDeducted > 0 ? `−${formatScore(ev.totalDeducted)}` : '0';

    $('resSkippedCount').textContent = String(ev.unansweredCount);
    $('resUnansweredMarks').textContent = formatSigned(ev.totalUnansweredDelta);

    $('resAccuracy').textContent = `${Math.round(ev.accuracy)}%`;
    $('resTimeTaken').textContent = formatTime(state.totalElapsedSeconds);

    // SVG Donut Ring
    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    const total = Math.max(1, ev.totalQuestions);
    const correctLen = (ev.correctCount / total) * circumference;
    const wrongLen = (ev.incorrectCount / total) * circumference;

    const ringCorrect = $('ringCorrect');
    const ringWrong = $('ringWrong');

    ringCorrect.style.strokeDasharray = `${correctLen} ${circumference}`;
    ringCorrect.style.strokeDashoffset = '0';

    ringWrong.style.strokeDasharray = `${wrongLen} ${circumference}`;
    ringWrong.style.strokeDashoffset = `${-correctLen}`;

    // Retry Wrong Only button
    const hasWrong = ev.incorrectCount > 0 || ev.unansweredCount > 0;
    $('retryWrongBtn').classList.toggle('hidden', !hasWrong);
    if (hasWrong) {
      const retryCount = ev.incorrectCount + ev.unansweredCount;
      $('retryWrongBtn').textContent = `Retry Missed (${retryCount})`;
    }

    // Update filter tabs
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.filter === state.reviewFilter);
    });

    renderReviewList();
  }

  function renderReviewList() {
    const ev = state.lastEvaluation;
    if (!ev) return;

    const list = $('reviewList');
    list.innerHTML = '';

    const filtered = ev.details.filter((d) => {
      if (state.reviewFilter === 'all') return true;
      if (state.reviewFilter === 'flagged') return state.flagged.has(d.index);
      return d.status === state.reviewFilter;
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'review-empty';
      empty.textContent = `No questions in the "${state.reviewFilter}" filter.`;
      list.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    filtered.forEach((d) => {
      const card = document.createElement('article');
      card.className = 'review-card';

      const head = document.createElement('div');
      head.className = 'review-card-head';

      const title = document.createElement('div');
      title.className = 'review-card-title';
      title.innerHTML = `<span>Question ${d.index + 1}</span>`;

      const statusBadge = document.createElement('span');
      if (d.status === 'correct') {
        statusBadge.className = 'badge badge-success';
        statusBadge.textContent = 'Correct';
      } else if (d.status === 'incorrect') {
        statusBadge.className = 'badge badge-danger';
        statusBadge.textContent = 'Incorrect';
      } else {
        statusBadge.className = 'badge badge-neutral';
        statusBadge.textContent = 'Unanswered';
      }
      title.appendChild(statusBadge);

      if (state.flagged.has(d.index)) {
        const flagBadge = document.createElement('span');
        flagBadge.className = 'badge badge-warn';
        flagBadge.textContent = 'Flagged';
        title.appendChild(flagBadge);
      }

      if (d.timeSpentSec > 0) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'tabular';
        timeSpan.textContent = `${d.timeSpentSec}s`;
        title.appendChild(timeSpan);
      }

      const marks = document.createElement('span');
      marks.className = 'review-card-marks tabular';
      marks.style.color =
        d.marksDelta > 0
          ? 'var(--success)'
          : d.marksDelta < 0
            ? 'var(--danger)'
            : 'var(--ink-muted)';
      marks.textContent = `${formatSigned(d.marksDelta)} marks`;

      head.appendChild(title);
      head.appendChild(marks);

      const qText = document.createElement('p');
      qText.className = 'review-question';
      qText.textContent = d.question.question;

      const optsGrid = document.createElement('div');
      optsGrid.className = 'review-options';

      OPTION_KEYS.forEach((key) => {
        const optEl = document.createElement('div');
        optEl.className = 'rev-opt';

        const isCorrectKey = d.correctOptions.includes(key);
        const isPicked = d.selected.includes(key);

        if (isCorrectKey) optEl.classList.add('correct');
        else if (isPicked) optEl.classList.add('wrong-picked');

        const k = document.createElement('span');
        k.className = 'rev-opt-key';
        k.textContent = `${key}.`;

        const txt = document.createElement('span');
        txt.textContent = d.question.options[key] || '(empty)';

        optEl.appendChild(k);
        optEl.appendChild(txt);

        if (isCorrectKey && isPicked) {
          const tag = document.createElement('span');
          tag.className = 'rev-opt-tag';
          tag.textContent = '✓ Your answer';
          optEl.appendChild(tag);
        } else if (isCorrectKey) {
          const tag = document.createElement('span');
          tag.className = 'rev-opt-tag';
          tag.textContent = 'Correct';
          optEl.appendChild(tag);
        } else if (isPicked) {
          const tag = document.createElement('span');
          tag.className = 'rev-opt-tag';
          tag.textContent = '✗ Your pick';
          optEl.appendChild(tag);
        }

        optsGrid.appendChild(optEl);
      });

      card.appendChild(head);
      card.appendChild(qText);
      card.appendChild(optsGrid);
      frag.appendChild(card);
    });

    list.appendChild(frag);
  }

  // ==================== EVENT BINDING ====================
  function bindEvents() {
    // Electron native menu Open CSV shortcut
    if (isElectron && window.electronAPI.onMenuOpenCsv) {
      window.electronAPI.onMenuOpenCsv(() => openCsvFile());
    }

    // Upload zone & buttons
    $('browseCsvBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      openCsvFile();
    });
    $('loadSampleBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      loadSample();
    });
    $('downloadTemplateBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      saveCsvFile('mcq_template.csv', TEMPLATE_CSV);
    });
    $('dropZone').addEventListener('click', () => openCsvFile());
    $('dropZone').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openCsvFile();
      }
    });

    $('browserFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => handleCsvLoaded(file.name, String(reader.result || ''));
      reader.readAsText(file, 'utf-8');
    });

    // Drag and drop CSV
    const dz = $('dropZone');
    ['dragenter', 'dragover'].forEach((evt) => {
      dz.addEventListener(evt, (e) => {
        e.preventDefault();
        dz.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dz.addEventListener(evt, (e) => {
        e.preventDefault();
        dz.classList.remove('drag-over');
      });
    });
    dz.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => handleCsvLoaded(file.name, String(reader.result || ''));
      reader.readAsText(file, 'utf-8');
    });

    // Warnings drawer toggle
    $('toggleWarningsBtn').addEventListener('click', () => {
      const drawer = $('warningsDrawer');
      const hidden = drawer.classList.toggle('hidden');
      $('toggleWarningsBtn').textContent = hidden ? 'View details' : 'Hide details';
    });

    // Question selection mode segmented control
    document.querySelectorAll('[data-select-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectMode = btn.dataset.selectMode;
        document.querySelectorAll('[data-select-mode]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        $('selectAllPanel').classList.toggle('hidden', state.selectMode !== 'all');
        $('selectRandomPanel').classList.toggle('hidden', state.selectMode !== 'random-n');
        $('selectCustomPanel').classList.toggle('hidden', state.selectMode !== 'custom');
        updateSetupSummary();
      });
    });

    $('randomCountInput').addEventListener('input', () => {
      state.randomCount = Number($('randomCountInput').value) || 0;
      updateSetupSummary();
    });

    $('pickerSearchInput').addEventListener('input', renderQuestionPicker);

    $('applyRangeBtn').addEventListener('click', () => {
      const rangeStr = $('pickerRangeInput').value;
      const set = parseSelectionRange(rangeStr, state.allQuestions.length);
      if (set.size > 0) {
        state.customSelectedIds = set;
        renderQuestionPicker();
        updateSetupSummary();
      }
    });
    $('pickerRangeInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('applyRangeBtn').click();
      }
    });

    $('selectAllQuestionsBtn').addEventListener('click', () => {
      state.customSelectedIds = new Set(state.allQuestions.map((q) => q.id));
      renderQuestionPicker();
      updateSetupSummary();
    });

    $('clearAllQuestionsBtn').addEventListener('click', () => {
      state.customSelectedIds.clear();
      renderQuestionPicker();
      updateSetupSummary();
    });

    $('invertSelectionBtn').addEventListener('click', () => {
      const next = new Set();
      state.allQuestions.forEach((q) => {
        if (!state.customSelectedIds.has(q.id)) next.add(q.id);
      });
      state.customSelectedIds = next;
      renderQuestionPicker();
      updateSetupSummary();
    });

    // Timer mode segmented control
    document.querySelectorAll('[data-timer-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.timerMode = btn.dataset.timerMode;
        document.querySelectorAll('[data-timer-mode]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        $('timerTotalConfig').classList.toggle('hidden', state.timerMode !== 'total');
        $('timerPerQConfig').classList.toggle('hidden', state.timerMode !== 'per-question');
        $('timerNoneConfig').classList.toggle('hidden', state.timerMode !== 'none');
        updateSetupSummary();
      });
    });

    ['totalMinutesInput', 'totalSecondsInput', 'perQuestionSecInput'].forEach((id) => {
      $(id).addEventListener('input', updateSetupSummary);
    });

    // Feedback mode radio cards
    document.querySelectorAll('[data-feedback-card]').forEach((card) => {
      const radio = card.querySelector('input[type="radio"]');
      radio.addEventListener('change', () => {
        state.feedbackMode = radio.value;
        document.querySelectorAll('[data-feedback-card]').forEach((c) =>
          c.classList.toggle('active', c === card)
        );
        updateSetupSummary();
      });
    });

    // Custom marking inputs & presets
    ['correctMarksInput', 'negativeMarksInput', 'unansweredMarksInput'].forEach((id) => {
      $(id).addEventListener('input', updateSetupSummary);
    });

    document.querySelectorAll('[data-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const [c, neg, un] = chip.dataset.preset.split(',');
        $('correctMarksInput').value = c;
        $('negativeMarksInput').value = neg;
        $('unansweredMarksInput').value = un;
        updateSetupSummary();
      });
    });

    // Start test
    $('startTestBtn').addEventListener('click', () => startTest());

    // Test navigation
    $('prevQBtn').addEventListener('click', () => goToQuestion(state.currentIndex - 1));
    $('nextQBtn').addEventListener('click', () => goToQuestion(state.currentIndex + 1));
    $('clearResponseBtn').addEventListener('click', clearCurrentResponse);
    $('flagQBtn').addEventListener('click', toggleCurrentFlag);
    $('checkAnswerBtn').addEventListener('click', revealCurrentAnswer);
    $('submitTestBtn').addEventListener('click', requestSubmitTest);
    $('finishTestHeaderBtn').addEventListener('click', requestSubmitTest);

    // Modal
    $('cancelSubmitBtn').addEventListener('click', closeConfirmModal);
    $('confirmSubmitBtn').addEventListener('click', () => finishTest(false));
    $('confirmModal').addEventListener('click', (e) => {
      if (e.target === $('confirmModal')) closeConfirmModal();
    });

    // Keyboard shortcuts during active test
    document.addEventListener('keydown', (e) => {
      if (!state.testActive) return;
      if (!$('confirmModal').classList.contains('hidden')) {
        if (e.key === 'Escape') closeConfirmModal();
        return;
      }

      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const key = e.key.toLowerCase();
      if (key === 'a' || key === '1') handleOptionClick('A');
      else if (key === 'b' || key === '2') handleOptionClick('B');
      else if (key === 'c' && e.shiftKey) clearCurrentResponse();
      else if (key === 'c' || key === '3') handleOptionClick('C');
      else if (key === 'd' || key === '4') handleOptionClick('D');
      else if (key === 'arrowright') goToQuestion(state.currentIndex + 1);
      else if (key === 'arrowleft') goToQuestion(state.currentIndex - 1);
      else if (key === 'f') toggleCurrentFlag();
      else if (key === 'escape') requestSubmitTest();
    });

    // Results actions
    $('exportResultsBtn').addEventListener('click', () => {
      if (!state.lastEvaluation) return;
      const csv = buildResultsCsv(state.lastEvaluation);
      const stamp = new Date().toISOString().slice(0, 10);
      saveCsvFile(`mcq-results-${stamp}.csv`, csv);
    });

    $('retakeTestBtn').addEventListener('click', () => {
      startTest(state.lastConfigQuestions);
    });

    $('retryWrongBtn').addEventListener('click', () => {
      if (!state.lastEvaluation) return;
      const missedIds = new Set(
        state.lastEvaluation.details
          .filter((d) => d.status !== 'correct')
          .map((d) => d.question.id)
      );
      const missed = state.allQuestions.filter((q) => missedIds.has(q.id));
      if (missed.length > 0) startTest(missed);
    });

    $('newConfigBtn').addEventListener('click', () => {
      stopTimer();
      state.testActive = false;
      $('topbarSubtitle').textContent = state.fileName || 'Cross-Platform Exam Runner';
      showView('setupView');
      updateSetupSummary();
    });

    // Review filter tabs
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.reviewFilter = tab.dataset.filter;
        document.querySelectorAll('.filter-tab').forEach((t) =>
          t.classList.toggle('active', t === tab)
        );
        renderReviewList();
      });
    });
  }

  // ==================== INIT ====================
  initTheme();
  bindEvents();
})();
