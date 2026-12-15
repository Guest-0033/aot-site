(() => {
    'use strict';

    const STORAGE_KEYS = {
        theme: 'novel-reader-theme-v1',
        fontSize: 'novel-reader-font-size-v1',
        read: 'novel-reader-read-v1',
        lastChapter: 'novel-reader-last-chapter-v1',
        scroll: 'novel-reader-scroll-positions-v1'
    };

    const FONT_MIN = 16;
    const FONT_MAX = 24;
    const FONT_DEFAULT = 19;
    const THEMES = ['day', 'paper', 'night'];

    const dom = {
        progressFill: document.getElementById('progressFill'),
        progressText: document.getElementById('progressText'),
        topChapterTitle: document.getElementById('topChapterTitle'),
        openToc: document.getElementById('openToc'),
        closeToc: document.getElementById('closeToc'),
        tocBottom: document.getElementById('tocBottom'),
        tocDrawer: document.getElementById('tocDrawer'),
        tocBackdrop: document.getElementById('tocBackdrop'),
        tocSearchInput: document.getElementById('tocSearchInput'),
        tocSummary: document.getElementById('tocSummary'),
        tocList: document.getElementById('tocList'),
        fontDecrease: document.getElementById('fontDecrease'),
        fontIncrease: document.getElementById('fontIncrease'),
        fontSizeLabel: document.getElementById('fontSizeLabel'),
        themeButtons: Array.from(document.querySelectorAll('[data-theme-option]')),
        chapterOrderLabel: document.getElementById('chapterOrderLabel'),
        chapterTitle: document.getElementById('chapterTitle'),
        chapterUpdated: document.getElementById('chapterUpdated'),
        chapterContent: document.getElementById('chapterContent'),
        chapterEnd: document.getElementById('chapterEnd'),
        readerState: document.getElementById('readerState'),
        readerFileFallback: document.getElementById('readerFileFallback'),
        chapterFileInput: document.getElementById('chapterFileInput'),
        prevChapter: document.getElementById('prevChapter'),
        nextChapter: document.getElementById('nextChapter')
    };

    let chapters = [];
    let currentIndex = -1;
    let readChapterIds = new Set();
    let scrollPositions = {};
    let scrollSaveTimer = null;
    let tocReturnFocus = null;

    function safeGet(key) {
        try {
            return localStorage.getItem(key);
        } catch (error) {
            return null;
        }
    }

    function safeSet(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (error) {
            // Local storage can be blocked in private browsing or hardened file settings.
        }
    }

    function readJsonStorage(key, fallback) {
        const raw = safeGet(key);
        if (!raw) return fallback;
        try {
            return JSON.parse(raw);
        } catch (error) {
            return fallback;
        }
    }

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function normalizeChapter(raw, index) {
        const order = Number(raw.order);
        const id = String(raw.id || `chapter-${index + 1}`).trim();
        const title = String(raw.title || `未命名章节 ${index + 1}`).trim();
        const content = String(raw.content || '').replace(/\r\n?/g, '\n');
        const updatedAt = String(raw.updatedAt || '');

        return {
            id,
            order: Number.isFinite(order) && order > 0 ? order : index + 1,
            title,
            content,
            updatedAt
        };
    }

    function formatUpdatedAt(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return `更新于 ${value}`;
        return `更新于 ${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
    }

    function contentToParagraphs(content) {
        return content
            .split(/\n+/)
            .map(line => line.trim())
            .filter(Boolean)
            .map(line => `<p>${escapeHtml(line)}</p>`)
            .join('');
    }

    function setReaderState(message, isError = false) {
        dom.readerState.textContent = message;
        dom.readerState.classList.toggle('error', isError);
    }

    function applyTheme(theme, persist = true) {
        const nextTheme = THEMES.includes(theme) ? theme : 'paper';
        document.documentElement.dataset.theme = nextTheme;
        dom.themeButtons.forEach(button => {
            const active = button.dataset.themeOption === nextTheme;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        if (persist) safeSet(STORAGE_KEYS.theme, nextTheme);
    }

    function applyFontSize(size, persist = true) {
        const parsed = Number(size);
        const nextSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Number.isFinite(parsed) ? parsed : FONT_DEFAULT));
        document.documentElement.style.setProperty('--reader-font-size', `${nextSize}px`);
        dom.fontSizeLabel.textContent = `${nextSize}px`;
        dom.fontDecrease.disabled = nextSize <= FONT_MIN;
        dom.fontIncrease.disabled = nextSize >= FONT_MAX;
        if (persist) safeSet(STORAGE_KEYS.fontSize, String(nextSize));
        return nextSize;
    }

    function getCurrentFontSize() {
        return Number(getComputedStyle(document.documentElement).getPropertyValue('--reader-font-size').replace('px', '')) || FONT_DEFAULT;
    }

    function updateProgress() {
        const scrollHeight = document.documentElement.scrollHeight;
        const scrollable = Math.max(0, scrollHeight - window.innerHeight);
        const atBottom = window.innerHeight + window.scrollY >= scrollHeight - 2;
        const percentage = scrollable === 0 ? 0 : (atBottom ? 100 : Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)));
        dom.progressFill.style.width = `${percentage}%`;
        dom.progressText.textContent = `${Math.round(percentage)}%`;
    }

    function saveReadingPosition() {
        if (currentIndex < 0 || !chapters[currentIndex]) return;
        const chapter = chapters[currentIndex];
        scrollPositions[chapter.id] = Math.max(0, window.scrollY);
        safeSet(STORAGE_KEYS.lastChapter, chapter.id);
        safeSet(STORAGE_KEYS.scroll, JSON.stringify(scrollPositions));
    }

    function markChapterRead(chapterId) {
        if (readChapterIds.has(chapterId)) return;
        readChapterIds.add(chapterId);
        safeSet(STORAGE_KEYS.read, JSON.stringify(Array.from(readChapterIds)));
    }

    function renderToc() {
        const query = dom.tocSearchInput.value.trim().toLowerCase();
        const filtered = chapters
            .map((chapter, index) => ({ chapter, index }))
            .filter(({ chapter }) => {
                if (!query) return true;
                return chapter.title.toLowerCase().includes(query)
                    || chapter.id.toLowerCase().includes(query)
                    || String(chapter.order).includes(query);
            });

        dom.tocSummary.textContent = `共 ${chapters.length} 章，当前显示 ${filtered.length} 章`;

        if (filtered.length === 0) {
            dom.tocList.innerHTML = '<li class="toc-empty">没有找到匹配的章节。</li>';
            return;
        }

        dom.tocList.innerHTML = filtered.map(({ chapter, index }) => {
            const isCurrent = index === currentIndex;
            const isRead = readChapterIds.has(chapter.id);
            const status = isCurrent ? '阅读中' : (isRead ? '已读' : '未读');
            return `
                <li>
                    <button type="button" class="toc-item ${isCurrent ? 'current' : ''}" data-index="${index}" ${isCurrent ? 'aria-current="true"' : ''}>
                        <span class="toc-order">${String(chapter.order).padStart(2, '0')}</span>
                        <span class="toc-title">${escapeHtml(chapter.title)}</span>
                        <span class="toc-status">${status}</span>
                    </button>
                </li>
            `;
        }).join('');
    }

    function openToc() {
        tocReturnFocus = document.activeElement;
        dom.tocDrawer.classList.add('open');
        dom.tocBackdrop.classList.add('open');
        dom.tocDrawer.setAttribute('aria-hidden', 'false');
        dom.openToc.setAttribute('aria-expanded', 'true');
        document.body.classList.add('toc-open');
        window.setTimeout(() => dom.tocSearchInput.focus(), 50);
    }

    function closeToc() {
        dom.tocDrawer.classList.remove('open');
        dom.tocBackdrop.classList.remove('open');
        dom.tocDrawer.setAttribute('aria-hidden', 'true');
        dom.openToc.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('toc-open');
        if (tocReturnFocus && typeof tocReturnFocus.focus === 'function') {
            tocReturnFocus.focus();
        }
    }

    function openChapter(index, options = {}) {
        if (index < 0 || index >= chapters.length) return;

        if (currentIndex >= 0) saveReadingPosition();

        currentIndex = index;
        const chapter = chapters[currentIndex];
        const paragraphHtml = contentToParagraphs(chapter.content);

        dom.chapterOrderLabel.textContent = `第 ${chapter.order} 章`;
        dom.chapterTitle.textContent = chapter.title;
        dom.chapterUpdated.textContent = formatUpdatedAt(chapter.updatedAt);
        dom.chapterContent.innerHTML = paragraphHtml || '<p>本章暂无正文。</p>';
        dom.chapterEnd.hidden = !paragraphHtml;
        dom.topChapterTitle.textContent = chapter.title;
        dom.prevChapter.disabled = currentIndex === 0;
        dom.nextChapter.disabled = currentIndex === chapters.length - 1;

        if (!options.restoreScroll) scrollPositions[chapter.id] = 0;
        safeSet(STORAGE_KEYS.lastChapter, chapter.id);
        safeSet(STORAGE_KEYS.scroll, JSON.stringify(scrollPositions));
        markChapterRead(chapter.id);
        renderToc();
        setReaderState('');

        document.title = `${chapter.title} - 进击的巨人同人小说`;
        try {
            const url = new URL(window.location.href);
            url.searchParams.set('chapter', chapter.id);
            history.replaceState(null, '', url);
        } catch (error) {
            // Hash-only or restricted file contexts may reject replaceState.
        }

        const savedPosition = options.restoreScroll ? Number(scrollPositions[chapter.id] || 0) : 0;
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                window.scrollTo({ top: savedPosition, left: 0, behavior: 'auto' });
                updateProgress();
            });
        });
    }

    function applyChapterData(data) {
        const source = Array.isArray(data) ? data : data && data.chapters;
        if (!Array.isArray(source) || source.length === 0) {
            throw new Error('chapters.json 中没有可用章节');
        }

        chapters = source
            .map(normalizeChapter)
            .filter(chapter => chapter.id && chapter.title && chapter.content.trim())
            .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh-CN'));

        if (chapters.length === 0) throw new Error('章节数据格式无效');

        const queryChapter = new URLSearchParams(window.location.search).get('chapter');
        const lastChapter = safeGet(STORAGE_KEYS.lastChapter);
        const preferredId = queryChapter || lastChapter;
        const preferredIndex = chapters.findIndex(chapter => chapter.id === preferredId);
        const initialIndex = preferredIndex >= 0 ? preferredIndex : 0;

        dom.readerFileFallback.hidden = true;
        openChapter(initialIndex, { restoreScroll: preferredIndex >= 0 && preferredId === lastChapter });
    }

    function showChapterLoadError(error) {
        const localProtocol = window.location.protocol === 'file:';
        const localHint = localProtocol
            ? ' 浏览器可能阻止本地页面自动读取 JSON，请点击下方按钮选择同目录的 chapters.json，或使用静态服务器访问。'
            : '';
        setReaderState(`无法加载 chapters.json。请确认该文件与 novel.html 位于同一目录，并使用有效 JSON 格式。${localHint}`, true);
        dom.readerFileFallback.hidden = !localProtocol;
        dom.topChapterTitle.textContent = '章节加载失败';
        dom.chapterTitle.textContent = '无法打开章节';
        dom.chapterContent.innerHTML = '<p>请检查 chapters.json 后刷新页面。</p>';
        dom.prevChapter.disabled = true;
        dom.nextChapter.disabled = true;
    }

    async function loadChapters() {
        setReaderState('正在读取 chapters.json...');

        try {
            const response = await fetch('chapters.json', { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            applyChapterData(await response.json());
        } catch (error) {
            showChapterLoadError(error);
        }
    }

    async function loadLocalChapterFile(file) {
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            applyChapterData(data);
        } catch (error) {
            dom.readerFileFallback.hidden = false;
            setReaderState(`所选文件无法读取：${error.message}`, true);
        }
    }

    function bindEvents() {
        dom.openToc.addEventListener('click', openToc);
        dom.tocBottom.addEventListener('click', openToc);
        dom.closeToc.addEventListener('click', closeToc);
        dom.tocBackdrop.addEventListener('click', closeToc);
        dom.tocSearchInput.addEventListener('input', renderToc);

        dom.tocList.addEventListener('click', event => {
            const button = event.target.closest('.toc-item');
            if (!button) return;
            closeToc();
            openChapter(Number(button.dataset.index));
        });

        dom.chapterFileInput.addEventListener('change', () => {
            const file = dom.chapterFileInput.files && dom.chapterFileInput.files[0];
            loadLocalChapterFile(file);
            dom.chapterFileInput.value = '';
        });

        dom.themeButtons.forEach(button => {
            button.addEventListener('click', () => applyTheme(button.dataset.themeOption));
        });

        dom.fontDecrease.addEventListener('click', () => {
            applyFontSize(getCurrentFontSize() - 1);
            updateProgress();
        });

        dom.fontIncrease.addEventListener('click', () => {
            applyFontSize(getCurrentFontSize() + 1);
            updateProgress();
        });

        dom.prevChapter.addEventListener('click', () => openChapter(currentIndex - 1));
        dom.nextChapter.addEventListener('click', () => openChapter(currentIndex + 1));

        window.addEventListener('scroll', () => {
            updateProgress();
            window.clearTimeout(scrollSaveTimer);
            scrollSaveTimer = window.setTimeout(saveReadingPosition, 140);
        }, { passive: true });

        window.addEventListener('beforeunload', saveReadingPosition);

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && dom.tocDrawer.classList.contains('open')) {
                closeToc();
            }
        });
    }

    function init() {
        const savedTheme = safeGet(STORAGE_KEYS.theme);
        const savedFontSize = safeGet(STORAGE_KEYS.fontSize);
        const savedRead = readJsonStorage(STORAGE_KEYS.read, []);
        const savedScroll = readJsonStorage(STORAGE_KEYS.scroll, {});

        readChapterIds = new Set(Array.isArray(savedRead) ? savedRead.map(String) : []);
        scrollPositions = savedScroll && typeof savedScroll === 'object' && !Array.isArray(savedScroll)
            ? savedScroll
            : {};

        applyTheme(savedTheme || 'paper', false);
        applyFontSize(savedFontSize || FONT_DEFAULT, false);
        bindEvents();
        renderToc();
        loadChapters();
    }

    init();
})();
