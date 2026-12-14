/**
 * NotebookLM Markdown Exporter - Content Script V3
 *
 * Features:
 * - Chat Export: Export entire conversation
 * - Studio Export: Export selected items with checkboxes (one file per item)
 * - SPA Support: Handles navigation between pages
 */

(function () {
  'use strict';

  // Configuration
  const CONFIG = {
    TIMEOUT_MS: 10000,
    RETRY_DELAY_MS: 100,
    MAX_RETRIES: 100,
    CONTENT_LOAD_DELAY_MS: 5000, // Wait for content to load after clicking item
    DOWNLOAD_DELAY_MS: 800, // Delay between multiple downloads
    SELECTORS: {
      CHAT_PANEL: '.chat-panel, chat-panel',
      CHAT_TOOLBAR: 'chat-panel-header, .chat-panel-header, .chat-panel .panel-header .chat-header-buttons, .chat-panel .panel-header',
      SOURCE_PANEL: 'section.source-panel, .source-panel',
      SOURCE_TOOLBAR: 'section.source-panel .panel-header, .source-panel .panel-header',
      NOTES_LIST: 'mat-expansion-panel[data-testid="notes-list"], .notes-category-panel',
      NOTE_ITEMS: 'div[data-testid="source-item"].single-source-container, [data-testid="source-item"]',
      STUDIO_PANEL: '.studio-panel',
      STUDIO_TOOLBAR: '.studio-panel .panel-header',
      STUDIO_ITEMS: 'artifact-library-note, artifact-library-item',
      // Content viewer: old UI used labs-tailwind-doc-viewer, new UI uses text-content-viewer
      DOC_VIEWER: 'labs-tailwind-doc-viewer, text-content-viewer',
      EDITABLE_NOTE_VIEWERS: [
        'note-editor [contenteditable="true"]',
        'note-editor .ql-editor',
        'note-editor .ProseMirror',
        'note-editor textarea:not(.note-header__editable-title)'
      ],
      MESSAGE_CONTAINER: ['.chat-panel-content', '.chat-panel', 'chat-panel', '.message-container', '.messages', '.conversation', '[role="log"]'],
      MESSAGE_ITEM: ['chat-message', '.individual-message', '[data-message-id]', '.message', '.chat-message'],
      USER_MESSAGE: ['.from-user-container', '[class*="from-user"]', '.user-message', '[data-role="user"]'],
      ASSISTANT_MESSAGE: ['.to-user-container', '[class*="to-user"]', '.assistant-message', '[data-role="assistant"]']
    }
  };

  /**
   * Create Chat export button
   */
  function createChatExportButton(id, text) {
    const button = createBaseExportButton(id, text);

    button.addEventListener('click', async () => {
      try {
        button.disabled = true;
        button.textContent = 'Exporting...';
        button.style.opacity = '0.7';

        const messages = extractChatMessages();
        if (messages.length === 0) {
          throw new Error('No messages found');
        }

        const markdown = convertToMarkdown(messages);
        const filename = generateChatFilename();
        downloadMarkdown(markdown, filename);

        showSuccessMessage(button, text);
      } catch (error) {
        console.debug('[NotebookLM Exporter] Chat export failed:', error);
        showErrorMessage(button, error.message, text);
      }
    });

    return button;
  }

  /**
   * Create Studio export button
   */
  function createStudioExportButton(id, text) {
    const button = createBaseExportButton(id, text);

    button.addEventListener('click', async () => {
      try {
        button.disabled = true;
        button.textContent = 'Exporting...';
        button.style.opacity = '0.7';

        await exportStudioItems(button, text);

      } catch (error) {
        showErrorMessage(button, error.message, text);
      }
    });

    return button;
  }

  /**
   * Create base export button with shared styling
   */
  function createBaseExportButton(id, text) {
    const button = document.createElement('button');
    button.id = id;
    button.textContent = text;
    button.setAttribute('aria-label', 'Export to Markdown');

    // Button styles - Blue color to distinguish from PDF extension
    Object.assign(button.style, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '8px 16px',
      marginLeft: '8px',
      background: '#1a73e8',  // Google Blue
      color: 'white',
      border: 'none',
      borderRadius: '20px',
      fontSize: '14px',
      fontWeight: '500',
      cursor: 'pointer',
      boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
      transition: 'all 0.2s ease',
      whiteSpace: 'nowrap',
      verticalAlign: 'middle'
    });

    // Hover effect
    button.addEventListener('mouseenter', () => {
      if (!button.disabled) {
        button.style.background = '#1557b0';
        button.style.boxShadow = '0 2px 6px rgba(0,0,0,0.2)';
      }
    });

    button.addEventListener('mouseleave', () => {
      if (!button.disabled) {
        button.style.background = '#1a73e8';
        button.style.boxShadow = '0 1px 3px rgba(0,0,0,0.12)';
      }
    });

    return button;
  }

  /**
   * Find injection target for Chat Export button
   * Priority: Left side of "Create notebook" button in top toolbar
   */
  function findChatExportTarget() {
    // 1. Check for "Create notebook" button
    const createNotebookBtn = document.querySelector('nb-button.create-notebook-button')
      || document.querySelector('button[aria-label="Create notebook"]')
      || document.querySelector('button[aria-label="新筆記本"]')
      || document.querySelector('button[aria-label="新增筆記本"]')
      || Array.from(document.querySelectorAll('button')).find(b => {
          const txt = (b.textContent || '').trim();
          const lbl = b.getAttribute('aria-label') || '';
          return txt.includes('Create notebook') || lbl.includes('Create notebook');
        });

    if (createNotebookBtn) {
      const targetElement = createNotebookBtn.closest('nb-button') || createNotebookBtn;
      if (targetElement && targetElement.parentElement) {
        return {
          type: 'before',
          parent: targetElement.parentElement,
          referenceNode: targetElement
        };
      }
    }

    // 2. Fallback to chat header or toolbar
    const chatToolbar = document.querySelector(CONFIG.SELECTORS.CHAT_TOOLBAR);
    if (chatToolbar) {
      return {
        type: 'append',
        parent: chatToolbar,
        referenceNode: null
      };
    }

    return null;
  }

  /**
   * Inject export buttons into toolbars
   */
  function injectExportButtons() {
    // Inject Chat Export button
    if (!document.getElementById('notebooklm-export-chat-btn')) {
      const target = findChatExportTarget();
      if (target) {
        const chatButton = createChatExportButton('notebooklm-export-chat-btn', 'Export');
        chatButton.style.marginRight = '8px';
        chatButton.style.marginLeft = '8px';

        if (target.type === 'before' && target.referenceNode) {
          target.parent.insertBefore(chatButton, target.referenceNode);
        } else {
          target.parent.appendChild(chatButton);
        }
        console.log('[NotebookLM Exporter] Chat Export button injected');
      }
    }

    // Inject Notes/Studio Export button into left Sources panel header
    const sourceToolbar = document.querySelector(CONFIG.SELECTORS.SOURCE_TOOLBAR);
    if (sourceToolbar && !document.getElementById('notebooklm-export-studio-btn')) {
      const exportButton = createStudioExportButton('notebooklm-export-studio-btn', 'Export');
      exportButton.style.marginLeft = '8px';
      exportButton.style.marginRight = '8px';
      exportButton.style.flexShrink = '0';

      let insertBeforeNode = null;
      const collapseBtn = sourceToolbar.querySelector(
        '.toggle-source-panel-button, button[aria-label*="Collapse"], button[aria-label*="Expand"]'
      );
      if (collapseBtn) {
        let directChild = collapseBtn;
        while (directChild && directChild.parentElement !== sourceToolbar) {
          directChild = directChild.parentElement;
        }
        if (directChild && directChild.parentElement === sourceToolbar) {
          insertBeforeNode = directChild;
        }
      }

      if (insertBeforeNode) {
        sourceToolbar.insertBefore(exportButton, insertBeforeNode);
      } else {
        sourceToolbar.appendChild(exportButton);
      }
      console.log('[NotebookLM Exporter] Left-panel Export button injected');
    }
  }

  /**
   * Create a radio button container for Notes / Studio items
   */
  function createStudioRadioOption(id, value, marginRight) {
    const radioContainer = document.createElement('div');
    radioContainer.className = 'studio-export-radio-container';
    Object.assign(radioContainer.style, {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: '0',
      marginRight,
      verticalAlign: 'middle',
      // Lift above full-card overlay buttons so clicks reach the radio
      position: 'relative',
      zIndex: '10'
    });

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'studio-export-item';
    radio.className = 'studio-export-radio';
    radio.id = id;
    radio.value = value;
    Object.assign(radio.style, {
      width: '18px',
      height: '18px',
      margin: '0',
      cursor: 'pointer',
      accentColor: '#1a73e8'
    });

    const stopPropagation = (event) => {
      event.stopPropagation();
    };
    radioContainer.addEventListener('click', stopPropagation);
    radio.addEventListener('click', stopPropagation);

    radioContainer.appendChild(radio);
    return { radioContainer, radio };
  }

  /**
   * Inject radio buttons next to left-panel Notes and right-panel Studio items
   */
  function injectStudioCheckboxes() {
    // 1. Left-side Notes list (Luminous UI moved Notes into .source-panel)
    const sourcePanel = document.querySelector(CONFIG.SELECTORS.SOURCE_PANEL);
    if (sourcePanel) {
      const notesLists = sourcePanel.querySelectorAll(CONFIG.SELECTORS.NOTES_LIST);
      let noteIndex = 0;

      notesLists.forEach((notesList) => {
        const noteItems = notesList.querySelectorAll(CONFIG.SELECTORS.NOTE_ITEMS);
        noteItems.forEach((noteElement) => {
          const currentIndex = noteIndex++;
          if (noteElement.querySelector('.studio-export-radio-container')) {
            return;
          }

          const { radioContainer, radio } = createStudioRadioOption(
            `note-radio-${currentIndex}`,
            currentIndex,
            '-4px'
          );

          // Auto-select only when clicking the note item itself, not native checkboxes/menus
          noteElement.addEventListener('click', (event) => {
            if (!event.target.closest('.select-checkbox-container, [data-testid="source-item-more-button"], .studio-export-radio-container')) {
              radio.checked = true;
            }
          });

          // Insert before .icon-and-menu-container so button.source-stretched-button stays :first-child
          const iconContainer = noteElement.querySelector('.icon-and-menu-container');
          noteElement.insertBefore(radioContainer, iconContainer || noteElement.firstChild);
        });
      });
    }

    // 2. Right-side Studio items (Reports, Study Guides, etc.)
    const studioPanel = document.querySelector(CONFIG.SELECTORS.STUDIO_PANEL);
    if (!studioPanel) {
      return;
    }

    const studioElements = studioPanel.querySelectorAll(CONFIG.SELECTORS.STUDIO_ITEMS);
    const nonDocIcons = [
      'audio_magic_eraser',
      'audio_spark',
      'subscriptions',
      'videocam',
      'flowchart',
      'slides',
      'stacked_bar_chart',
      'auto_stories'
    ];

    studioElements.forEach((itemElement, index) => {
      if (itemElement.querySelector('.studio-export-radio-container')) {
        return;
      }

      const itemText = itemElement.textContent || '';
      if (nonDocIcons.some(icon => itemText.includes(icon))) {
        return;
      }

      const { radioContainer, radio } = createStudioRadioOption(
        `studio-radio-${index}`,
        index,
        '8px'
      );

      itemElement.addEventListener('click', () => {
        radio.checked = true;
      });

      itemElement.style.display = 'flex';
      itemElement.style.flexDirection = 'row';
      itemElement.style.alignItems = 'center';

      itemElement.insertBefore(radioContainer, itemElement.firstChild);
    });
  }

  /**
   * Check whether Studio panel is on its home/collapsed/hidden state
   */
  function isStudioHomeState(studioPanel) {
    if (!studioPanel) {
      return true;
    }

    const panelState = studioPanel.getAttribute('data-panel-state');
    if (panelState) {
      return panelState === 'studio-home'
        || panelState === 'studio-collapsed'
        || panelState === 'studio-hidden';
    }

    // Legacy UI fallback when data-panel-state is absent
    return !studioPanel.querySelector(
      `note-editor, report-viewer, ${CONFIG.SELECTORS.DOC_VIEWER}`
    );
  }

  /**
   * Find the active content viewer/editor element inside an open Studio view
   */
  function findOpenStudioContentElement(studioPanel) {
    if (!studioPanel || isStudioHomeState(studioPanel)) {
      return null;
    }

    const primarySelectors = [
      'note-editor labs-tailwind-doc-viewer',
      'report-viewer labs-tailwind-doc-viewer, report-viewer text-content-viewer',
      CONFIG.SELECTORS.DOC_VIEWER,
      ...CONFIG.SELECTORS.EDITABLE_NOTE_VIEWERS
    ];

    for (const selector of primarySelectors) {
      const element = studioPanel.querySelector(selector);
      if (element) {
        return element;
      }
    }

    // Fallback containers only when note-editor or report-viewer is mounted
    if (studioPanel.querySelector('note-editor, report-viewer')) {
      const fallbackSelectors = [
        'note-editor .note-editor-wrapper',
        'note-editor .note-editor',
        'report-viewer .report-content',
        '.panel-content-report-viewer',
        '.artifact-content',
        '.artifact-viewer'
      ];

      for (const selector of fallbackSelectors) {
        const element = studioPanel.querySelector(selector);
        if (element) {
          return element;
        }
      }
    }

    return null;
  }

  /**
   * Extract trimmed plain text from a content element or textarea
   */
  function getContentText(element) {
    if (!element) {
      return '';
    }
    if (element.tagName === 'TEXTAREA') {
      return (element.value || '').trim();
    }
    return (element.textContent || '').trim();
  }

  /**
   * Extract item title from a left-panel Note or right-panel Studio list item
   */
  function extractItemTitle(itemElement) {
    if (!itemElement) {
      return 'Studio-Item';
    }

    const titleEl = itemElement.querySelector(
      '[data-testid="source-item-title"], .source-title, .artifact-title'
    );
    const titleText = titleEl ? titleEl.textContent.trim() : '';
    if (titleText) {
      return titleText;
    }

    const stretchedLabel = itemElement
      .querySelector('button.source-stretched-button')
      ?.getAttribute('aria-label')
      ?.trim();
    return stretchedLabel || 'Studio-Item';
  }

  /**
   * Extract title of the currently open Note or Studio document
   */
  function extractOpenStudioTitle(studioPanel, fallbackItemElement) {
    const titleInput = studioPanel.querySelector(
      'note-editor input.note-header__editable-title, note-editor input[formcontrolname="name"], note-editor input[aria-label*="title"]'
    );
    if (titleInput && titleInput.value && titleInput.value.trim()) {
      return titleInput.value.trim();
    }

    const openedLeftNote = document.querySelector(
      'mat-expansion-panel[data-testid="notes-list"] [data-testid="source-item"].opened [data-testid="source-item-title"], .notes-category-panel [data-testid="source-item"].opened .source-title'
    );
    if (openedLeftNote && openedLeftNote.textContent.trim()) {
      return openedLeftNote.textContent.trim();
    }

    const reportHeading = studioPanel.querySelector(
      'report-viewer h1, report-viewer .report-title, .panel-content-report-viewer h1, .artifact-title'
    );
    if (reportHeading && reportHeading.textContent.trim()) {
      return reportHeading.textContent.trim();
    }

    if (fallbackItemElement) {
      return extractItemTitle(fallbackItemElement);
    }

    return 'Studio-Item';
  }

  /**
   * Export currently open Note/document or selected Radio item
   */
  async function exportStudioItems(button, originalText) {
    const studioPanel = document.querySelector(CONFIG.SELECTORS.STUDIO_PANEL);
    if (!studioPanel) {
      throw new Error('Studio panel not found');
    }

    let openedByExtension = false;
    let selectedItemElement = null;

    try {
      button.textContent = 'Exporting...';

      // Priority 1: Export what is currently open in Studio (WYSIWYG)
      let contentSource = findOpenStudioContentElement(studioPanel);

      // Priority 2: Nothing open -> find checked radio item and open it
      if (!contentSource) {
        const selectedRadio = document.querySelector('.studio-export-radio:checked');
        if (!selectedRadio) {
          throw new Error('Open a note or select an item first');
        }

        selectedItemElement = selectedRadio.closest(
          '[data-testid="source-item"], artifact-library-note, artifact-library-item'
        );
        if (!selectedItemElement) {
          throw new Error('Note element not found');
        }

        const itemButton = selectedItemElement.querySelector(
          'button.source-stretched-button, button.artifact-stretched-button, .artifact-item-button'
        ) || selectedItemElement.querySelector('button');

        const itemTitle = extractItemTitle(selectedItemElement);
        console.log(`[NotebookLM Exporter] Opening item: "${itemTitle}"`);
        button.textContent = 'Opening Note...';
        openedByExtension = true;

        if (itemButton) {
          itemButton.click();
        } else {
          selectedItemElement.click();
        }

        await waitForNoteContent(studioPanel, CONFIG.CONTENT_LOAD_DELAY_MS);
        contentSource = findOpenStudioContentElement(studioPanel);

        if (!contentSource) {
          throw new Error('Failed to load Note content');
        }
      }

      const title = extractOpenStudioTitle(studioPanel, selectedItemElement);
      console.log(`[NotebookLM Exporter] Exporting: "${title}"`);
      button.textContent = 'Extracting content...';

      const content = extractStudioItemContent(studioPanel, contentSource);
      if (!content || content.textContent.trim().length === 0) {
        throw new Error('Note content is empty');
      }

      const markdown = convertStudioItemToMarkdown(title, content);
      const filename = generateStudioFilename(title);
      downloadMarkdown(markdown, filename);

      console.log(`[NotebookLM Exporter] Successfully exported: "${title}"`);

      if (openedByExtension) {
        await navigateBackToStudioList(studioPanel);
      }

      showSuccessMessage(button, originalText);

    } catch (error) {
      console.debug('[NotebookLM Exporter] Export failed:', error);
      if (openedByExtension) {
        try {
          await navigateBackToStudioList(studioPanel);
        } catch (navError) {
          console.warn('[NotebookLM Exporter] Failed to navigate back:', navError);
        }
      }
      throw error;
    }
  }

  /**
   * Wait for Note or Studio document content to load
   */
  async function waitForNoteContent(studioPanel, maxWaitMs) {
    const startTime = Date.now();
    const checkInterval = 100;

    while (Date.now() - startTime < maxWaitMs) {
      const loadingOverlay = studioPanel.querySelector('.note-editor-loading-overlay');
      const contentEl = findOpenStudioContentElement(studioPanel);

      if (contentEl && !loadingOverlay) {
        if (getContentText(contentEl).length > 0) {
          // Allow one brief settle tick for Angular bindings to complete
          await new Promise(resolve => setTimeout(resolve, 150));
          console.log(`[NotebookLM Exporter] Note content loaded (${Date.now() - startTime}ms)`);
          return;
        }

        // If an editable note is already mounted and empty after 800ms, let export report empty content
        if (studioPanel.querySelector('note-editor') && Date.now() - startTime > 800) {
          return;
        }
      }

      await new Promise(resolve => setTimeout(resolve, checkInterval));
    }

    throw new Error(`Timeout waiting for Note content to load (${maxWaitMs}ms)`);
  }

  /**
   * Navigate back to Studio home view
   */
  async function navigateBackToStudioList(studioPanel) {
    try {
      if (isStudioHomeState(studioPanel)) {
        console.log('[NotebookLM Exporter] Already on Studio home view');
        return;
      }

      const isPanelCollapseButton = (btn) => {
        if (!btn) {
          return true;
        }
        const aria = btn.getAttribute('aria-label') || '';
        return btn.classList.contains('toggle-studio-panel-button')
          || aria.includes('Collapse studio panel');
      };

      const closeButtonSelectors = [
        'button[aria-label="Close note view"]',
        '.panel-header button[aria-label*="Close"]',
        '.panel-header button[aria-label*="close"]',
        '.panel-header button[aria-label*="Back"]',
        '.panel-header button[aria-label*="back"]'
      ];

      let backButton = null;
      for (const selector of closeButtonSelectors) {
        const candidate = studioPanel.querySelector(selector);
        if (candidate && !isPanelCollapseButton(candidate)) {
          backButton = candidate;
          console.log(`[NotebookLM Exporter] Found close button with selector: ${selector}`);
          break;
        }
      }

      if (!backButton) {
        const headerButtons = studioPanel.querySelectorAll('.panel-header button');
        for (const btn of headerButtons) {
          if (isPanelCollapseButton(btn)) {
            continue;
          }
          const icon = btn.querySelector('mat-icon');
          const iconText = icon ? icon.textContent.trim() : '';
          if (iconText === 'collapse_content' || iconText === 'arrow_back' || iconText === 'close') {
            backButton = btn;
            console.log(`[NotebookLM Exporter] Found close button by icon: ${iconText}`);
            break;
          }
        }
      }

      if (!backButton) {
        backButton = studioPanel.querySelector('.panel-header .panel-header-clickable');
      }

      if (backButton) {
        console.log('[NotebookLM Exporter] Navigating back to Studio home');
        backButton.click();

        const startTime = Date.now();
        while (Date.now() - startTime < 1000) {
          if (isStudioHomeState(studioPanel)) {
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      } else {
        console.warn('[NotebookLM Exporter] Back/close button not found, staying on Note page');
      }
    } catch (error) {
      console.warn('[NotebookLM Exporter] Error navigating back:', error);
    }
  }

  /**
   * Extract and clean content from currently displayed Studio item
   */
  function extractStudioItemContent(studioPanelArg, prefoundElement) {
    const studioPanel = studioPanelArg || document.querySelector(CONFIG.SELECTORS.STUDIO_PANEL);
    if (!studioPanel) {
      return document.createElement('div');
    }

    const contentElement = prefoundElement || findOpenStudioContentElement(studioPanel);
    if (!contentElement) {
      console.warn('[NotebookLM Exporter] No open content viewer/editor found');
      return document.createElement('div');
    }

    if (contentElement.tagName === 'TEXTAREA') {
      const container = document.createElement('div');
      const lines = (contentElement.value || '').split(/\r?\n/);
      lines.forEach((line) => {
        const p = document.createElement('p');
        p.textContent = line;
        container.appendChild(p);
      });
      return container;
    }

    const cloned = contentElement.cloneNode(true);
    const editorChromeSelectors = [
      '.ql-toolbar',
      '.note-editor-loading-overlay',
      '.note-title-container',
      '.note-autosave-status',
      '.note-view-footer',
      '.read-only-notice',
      '.note-editor-delete-button'
    ];
    editorChromeSelectors.forEach((selector) => {
      cloned.querySelectorAll(selector).forEach(el => el.remove());
    });

    const textContent = cloned.textContent?.trim() || '';
    console.log(`[NotebookLM Exporter] Content extracted: ${textContent.length} chars`);
    return cloned;
  }

  /**
   * Convert Studio item content to Markdown
   */
  function convertStudioItemToMarkdown(title, contentElement) {
    const turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
      emDelimiter: '_'
    });

    turndownService.addRule('removeScripts', {
      filter: ['script', 'style', 'noscript'],
      replacement: () => ''
    });

    // Build markdown
    let markdown = '';

    // Add frontmatter
    const timestamp = new Date().toISOString();
    markdown += `---\n`;
    markdown += `exported: ${timestamp}\n`;
    markdown += `source: NotebookLM Studio\n`;
    markdown += `title: ${title}\n`;
    markdown += `---\n\n`;
    markdown += `# ${title}\n\n`;
    markdown += `Exported: ${new Date().toLocaleString()}\n\n`;
    markdown += `---\n\n`;

    // Convert content
    const htmlContent = contentElement.innerHTML;
    const markdownContent = turndownService.turndown(htmlContent);
    markdown += markdownContent.trim() + '\n';

    // Clean up excessive newlines
    markdown = markdown.replace(/\n{3,}/g, '\n\n');

    return markdown;
  }

  /**
   * Generate filename for Studio item
   */
  function generateStudioFilename(title) {
    // Clean title for filename
    const cleanTitle = title
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')  // Replace non-alphanumeric (including Chinese) with dash
      .replace(/^-+|-+$/g, '')  // Remove leading/trailing dashes
      .substring(0, 50);  // Limit length

    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];

    return `notebooklm-studio-${cleanTitle}-${dateStr}.md`;
  }

  /**
   * Extract chat messages from the DOM
   */
  function extractChatMessages() {
    const messages = [];
    const chatPanel = document.querySelector(CONFIG.SELECTORS.CHAT_PANEL);

    if (!chatPanel) {
      console.log('[NotebookLM Exporter] Chat panel not found');
      return messages;
    }

    // Try to find individual messages
    let messageElements = [];
    for (const selector of CONFIG.SELECTORS.MESSAGE_ITEM) {
      messageElements = Array.from(chatPanel.querySelectorAll(selector));
      if (messageElements.length > 0) {
        console.log(`[NotebookLM Exporter] Found ${messageElements.length} messages with selector: ${selector}`);
        break;
      }
    }

    // Fallback 1: If no messages found, check for notebook summary in empty state
    if (messageElements.length === 0) {
      const summaryContent = chatPanel.querySelector('.chat-panel-empty-state .summary-content, .notebook-summary');
      if (summaryContent && summaryContent.textContent.trim().length > 10) {
        console.log('[NotebookLM Exporter] Found notebook summary in empty state');
        return [{
          role: 'assistant',
          content: cleanChatMessageContent(summaryContent)
        }];
      }
    }

    // Fallback 2: Generic approach
    if (messageElements.length === 0) {
      const allDivs = Array.from(chatPanel.querySelectorAll('div'));
      messageElements = allDivs.filter(div => {
        const text = div.textContent?.trim();
        return text && text.length > 10 && div.children.length > 0;
      });
      console.log(`[NotebookLM Exporter] Using generic div selection: ${messageElements.length} candidates`);
    }

    // Extract messages and infer roles with deduplication
    const seenContent = new Set();

    messageElements.forEach((element, index) => {
      if (!element.textContent?.trim()) {
        return;
      }

      // Skip if this element is a child of another message element
      const isNested = messageElements.some((other, otherIndex) => {
        return otherIndex !== index && other.contains(element);
      });

      if (isNested) {
        return;
      }

      // Identify role
      let role = null;
      for (const selector of CONFIG.SELECTORS.USER_MESSAGE) {
        if (element.matches(selector) || element.querySelector(selector)) {
          role = 'user';
          break;
        }
      }

      if (!role) {
        for (const selector of CONFIG.SELECTORS.ASSISTANT_MESSAGE) {
          if (element.matches(selector) || element.querySelector(selector)) {
            role = 'assistant';
            break;
          }
        }
      }

      // Fallback: alternate based on position
      if (!role) {
        if (messages.length === 0) {
          role = 'user';
        } else {
          const lastRole = messages[messages.length - 1].role;
          role = lastRole === 'user' ? 'assistant' : 'user';
        }
      }

      // Extract inner content node if available
      const contentNode = element.querySelector('.message-text-content, labs-tailwind-doc-viewer, .message-content') || element;

      // Clone and clean the message content
      const cleanedContent = cleanChatMessageContent(contentNode);
      const contentText = cleanedContent.textContent?.trim();

      // Skip if content is too short or already seen
      if (!contentText || contentText.length < 5) {
        return;
      }

      // Create a content signature for deduplication
      const contentSignature = contentText.substring(0, 200);
      if (seenContent.has(contentSignature)) {
        console.log(`[NotebookLM Exporter] Skipping duplicate message: "${contentSignature.substring(0, 50)}..."`);
        return;
      }

      seenContent.add(contentSignature);

      messages.push({
        role,
        content: cleanedContent
      });
    });

    console.log(`[NotebookLM Exporter] Extracted ${messages.length} unique messages`);
    return messages;
  }

  /**
   * Clean chat message content by removing UI elements
   */
  function cleanChatMessageContent(element) {
    const cloned = element.cloneNode(true);

    // Remove common UI elements
    const uiSelectors = [
      'button',                      // All buttons
      '.mdc-button',                 // Material Design buttons
      '.mat-mdc-button',             // Angular Material buttons
      '[role="button"]',             // Button-like elements
      'mat-icon',                    // Material icons
      '[class*="toolbar"]',          // Toolbars
      '[class*="action"]',           // Action buttons
      '.thumb-up',                   // Thumbs up/down
      '.thumb-down',
      '[aria-label*="Copy"]',        // Copy buttons
      '[aria-label*="Save"]',        // Save buttons
      '[aria-label*="Refresh"]',     // Refresh buttons
      '[class*="emoji"]',            // Emoji picker
      'input',                       // Input fields
      'form',                        // Forms
      'omnibar',                     // NotebookLM omnibar (follow-up questions)
      'query-box',                   // Query input box
      'follow-up',                   // Follow-up suggestions
      'scroll-carousel',             // Carousel for follow-up chips
      '.follow-up-chip',             // Individual follow-up question chips
      '.omnibar-container',          // Omnibar container
      '.query-box-container',        // Query box container
      'textarea[placeholder*="typing"]', // Query input textarea
      '.thought-display',            // Thought display container
      '.thinking-process',           // Thinking process
      'mat-expansion-panel-header'   // Thought collapsible header
    ];

    uiSelectors.forEach(selector => {
      const elements = cloned.querySelectorAll(selector);
      elements.forEach(el => el.remove());
    });

    // Remove specific text patterns (UI labels)
    const textNodesToRemove = [];
    const walker = document.createTreeWalker(
      cloned,
      NodeFilter.SHOW_TEXT,
      null,
      false
    );

    const uiTextPatterns = [
      /^Search results$/,
      /^No emoji found$/,
      /^Recently used$/,
      /^Loading$/,
      /^keep$/,
      /^Save to note$/,
      /^copy_all$/,
      /^thumb_up$/,
      /^thumb_down$/,
      /^keep_pin$/,
      /^subscriptions$/,
      /^audio_magic_eraser$/,
      /^Video Overview$/,
      /^Audio Overview$/,
      /^flowchart$/,
      /^Thoughts$/,
      /^expand_more$/,
      /^expand_less$/,
      /^Mind Map$/,
      /^arrow_forward$/,
      /^keyboard_arrow_down$/,
      /^\d+ sources$/,
      /^quick_phrases$/,
      /^Refresh$/,
      /^tune$/,
      /^Start typing\.\.\.$/,
      /^chevron_right$/,
      /^chevron_left$/
    ];

    while (walker.nextNode()) {
      const textNode = walker.currentNode;
      const text = textNode.textContent.trim();

      // Check if this text matches any UI pattern
      if (uiTextPatterns.some(pattern => pattern.test(text))) {
        textNodesToRemove.push(textNode);
      }
    }

    // Remove identified text nodes
    textNodesToRemove.forEach(node => {
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
    });

    return cloned;
  }

  /**
   * Convert chat messages to Markdown format
   */
  function convertToMarkdown(messages) {
    const turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
      emDelimiter: '_'
    });

    turndownService.addRule('removeScripts', {
      filter: ['script', 'style', 'noscript'],
      replacement: () => ''
    });

    let markdown = '';

    // Add frontmatter
    const timestamp = new Date().toISOString();
    markdown += `---\n`;
    markdown += `exported: ${timestamp}\n`;
    markdown += `source: NotebookLM\n`;
    markdown += `---\n\n`;
    markdown += `# NotebookLM Conversation\n\n`;
    markdown += `Exported: ${new Date().toLocaleString()}\n\n`;
    markdown += `---\n\n`;

    // Convert each message
    messages.forEach((msg, index) => {
      const role = msg.role === 'user' ? 'User' : 'Assistant';
      markdown += `## ${role}\n\n`;

      const htmlContent = msg.content.innerHTML;
      const markdownContent = turndownService.turndown(htmlContent);

      markdown += markdownContent.trim() + '\n\n';

      if (index < messages.length - 1) {
        markdown += `---\n\n`;
      }
    });

    markdown = markdown.replace(/\n{3,}/g, '\n\n');

    return markdown;
  }

  /**
   * Generate filename for chat export
   */
  function generateChatFilename() {
    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];
    const timeStr = date.toTimeString().split(' ')[0].replace(/:/g, '-');
    return `notebooklm-chat-${dateStr}-${timeStr}.md`;
  }

  /**
   * Download markdown content as a file
   */
  function downloadMarkdown(content, filename) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(url), 100);

    console.log(`[NotebookLM Exporter] Downloaded: ${filename}`);
  }

  /**
   * Show success message on button
   */
  function showSuccessMessage(button, originalText) {
    button.textContent = 'Downloaded!';
    button.style.background = '#34a853';
    button.style.opacity = '1';

    setTimeout(() => {
      button.textContent = originalText;
      button.style.background = '#1a73e8';
      button.disabled = false;
    }, 2000);
  }

  /**
   * Show error message on button
   */
  function showErrorMessage(button, message, originalText) {
    button.textContent = message.startsWith('Error:') ? message : `Error: ${message}`;
    button.style.background = '#ea4335';
    button.style.opacity = '1';
    button.style.fontSize = '12px';

    setTimeout(() => {
      button.textContent = originalText;
      button.style.background = '#1a73e8';
      button.style.fontSize = '14px';
      button.disabled = false;
    }, 5000);
  }

  /**
   * DOM Observer to handle SPA navigation and dynamic content
   */
  class NotebookObserver {
    constructor() {
      this.lastUrl = location.href;
      this.observer = null;
      this.persistenceInterval = null;
    }

    start() {
      console.log('[NotebookLM Exporter] Starting observer...');

      // Initial injection attempt
      this.attemptInjection();

      // Watch for DOM changes (navigation, loading, etc.)
      this.observer = new MutationObserver((mutations) => {
        // Check for URL change
        if (location.href !== this.lastUrl) {
          console.log('[NotebookLM Exporter] URL changed:', location.href);
          this.lastUrl = location.href;
          this.attemptInjection();
        }

        // Check for relevant DOM additions
        let shouldInject = false;
        for (const mutation of mutations) {
          if (mutation.addedNodes.length > 0) {
            shouldInject = true;
            break;
          }
        }

        if (shouldInject) {
          this.attemptInjection();
        }
      });

      this.observer.observe(document.body, {
        childList: true,
        subtree: true
      });

      // Persistence check: Ensure buttons stay in the DOM
      // This handles cases where the framework removes our buttons after injection
      this.persistenceInterval = setInterval(() => {
        this.attemptInjection();
      }, 1000);
    }

    attemptInjection() {
      // Try to inject buttons if toolbars are present
      injectExportButtons();
      injectStudioCheckboxes();
    }
  }

  /**
   * Main entry point
   */
  function main() {
    try {
      console.log('[NotebookLM Exporter] Initializing V3 (SPA Support)...');
      const observer = new NotebookObserver();
      observer.start();
    } catch (error) {
      console.debug('[NotebookLM Exporter] Initialization failed:', error);
    }
  }

  // Run when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }

})();
