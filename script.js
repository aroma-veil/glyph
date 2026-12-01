(() => {
    "use strict";

    /* --------------------------------------------------
       CONSTANTS
    -------------------------------------------------- */

    const ZERO_WIDTH_SPACE = "​";
    const HISTORY_LIMIT = 100;
    const STATUS_FLASH_MS = 1500;
    const PALETTE_KEY = "glyph-palette";
    const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

    // Minecraft's named chat colors, used for the preview and the picker.
    const MINECRAFT_COLORS = {
        black: "#000000",
        dark_blue: "#0000aa",
        dark_green: "#00aa00",
        dark_aqua: "#00aaaa",
        dark_red: "#aa0000",
        dark_purple: "#aa00aa",
        gold: "#ffaa00",
        gray: "#aaaaaa",
        dark_gray: "#555555",
        blue: "#5555ff",
        green: "#55ff55",
        aqua: "#55ffff",
        red: "#ff5555",
        light_purple: "#ff55ff",
        yellow: "#ffff55",
        white: "#ffffff"
    };

    const DEFAULT_PALETTE = [
        { name: "mint", hex: "#a7d7bd" },
        { name: "violet", hex: "#b69cff" },
        { name: "gold", hex: "#e8c879" },
        { name: "rose", hex: "#e99aa8" },
        { name: "ice", hex: "#91c9df" }
    ];

    const SYMBOLS = {
        ornaments: [
            "✦", "✧", "◆", "◇", "★", "☆", "✶",
            "✷", "✹", "※", "⁕", "⁂"
        ],

        shapes: [
            "•", "◦", "▪", "▫", "■", "□", "▣",
            "▢", "▸", "▹", "●", "○", "◉", "⊙"
        ],

        arrows: [
            "➤", "➜", "➔", "→", "←", "↑", "↓",
            "↗", "↘", "↔", "⇢", "⇠", "➟"
        ],

        cards: [
            "♠", "♣", "♥", "♦", "♤", "♧",
            "♡", "♢", "♜", "♞", "♛", "♚"
        ],

        fantasy: [
            "⚔", "⚒", "⚓", "⚑", "⚡", "☠",
            "☯", "☄", "☘", "☀", "☂", "⛏",
            "🗡", "🛡", "🔱", "🎯"
        ]
    };

    // Default "source target" per NBT source type.
    const NBT_TARGETS = {
        entity: { value: "@s", placeholder: "@s" },
        block: { value: "~ ~ ~", placeholder: "~ ~ ~ or x y z" },
        storage: { value: "", placeholder: "namespace:id" }
    };

    /* --------------------------------------------------
       ELEMENTS AND STATE
    -------------------------------------------------- */

    const $ = selector => document.querySelector(selector);

    const editor = $("#editor");
    const output = $("#jsonOutput");
    const preview = $("#preview");
    const statusBar = $("#status");
    const symbolToggle = $("#symbolToggle");
    const symbolMenu = $("#symbolMenu");
    const modalBackdrop = $("#modalBackdrop");
    const modalFields = $("#modalFields");
    const modalError = $("#modalError");
    const commandButtons = [...document.querySelectorAll("[data-command]")];

    let savedRange = null;
    let editingToken = null;
    let modalType = "";
    let modalOpener = null;
    let pretty = true;
    let lastOutput = null;
    let statusTimer = 0;

    let palette = loadPalette();
    let undoStack = [];
    let undoIndex = -1;

    /* --------------------------------------------------
       STATUS
    -------------------------------------------------- */

    function setStatus(text, isError = false) {
        statusBar.textContent = text;
        statusBar.classList.toggle("error", isError);
    }

    // Show a short message, then go back to the normal JSON status.
    function flashStatus(text, isError = false) {
        clearTimeout(statusTimer);
        setStatus(text, isError);
        statusTimer = setTimeout(updateOutput, STATUS_FLASH_MS);
    }

    /* --------------------------------------------------
       PALETTE STORAGE
    -------------------------------------------------- */

    function validHex(value) {
        return HEX_PATTERN.test(value);
    }

    function isValidSwatch(color) {
        return Boolean(color) &&
            typeof color.name === "string" &&
            validHex(color.hex);
    }

    function loadPalette() {
        try {
            const stored = JSON.parse(
                localStorage.getItem(PALETTE_KEY) || "null"
            );

            if (Array.isArray(stored)) {
                const valid = stored.filter(isValidSwatch);

                // An intentionally empty palette is fine; a fully
                // corrupt one falls back to the defaults.
                if (valid.length || !stored.length) {
                    return valid;
                }
            }
        } catch {
            // Storage unavailable or corrupt: use the defaults.
        }

        return DEFAULT_PALETTE.map(color => ({ ...color }));
    }

    function savePalette() {
        try {
            localStorage.setItem(PALETTE_KEY, JSON.stringify(palette));
        } catch {
            flashStatus("could not save the palette", true);
        }
    }

    /* --------------------------------------------------
       EDITOR SELECTION
    -------------------------------------------------- */

    // The current selection range, only if it is inside the editor.
    function getEditorRange() {
        const selection = window.getSelection();

        if (!selection || !selection.rangeCount) {
            return null;
        }

        const range = selection.getRangeAt(0);

        return editor.contains(range.startContainer) &&
            editor.contains(range.endContainer)
            ? range
            : null;
    }

    function saveSelection() {
        const range = getEditorRange();

        if (range) {
            savedRange = range.cloneRange();
        }
    }

    function restoreSelection() {
        if (!savedRange) return false;

        // Make sure the saved range still belongs to the editor.
        if (
            !editor.contains(savedRange.startContainer) ||
            !editor.contains(savedRange.endContainer)
        ) {
            savedRange = null;
            return false;
        }

        const selection = window.getSelection();

        selection.removeAllRanges();
        selection.addRange(savedRange);

        return true;
    }

    // Focus the editor without overwriting a live selection that is
    // already inside it; otherwise bring back the saved one.
    function focusEditor() {
        const hadSelection = Boolean(getEditorRange());

        editor.focus();

        if (!hadSelection) {
            restoreSelection();
        }
    }

    function setSelection(range) {
        const selection = window.getSelection();

        selection.removeAllRanges();
        selection.addRange(range);

        saveSelection();
    }

    // Insert a node at the caret (or the end of the editor).
    // Chips get a zero-width text node after them so the caret
    // can sit behind a non-editable element.
    function insertNodeAtCaret(node, withSpacer = false) {
        focusEditor();

        let range = getEditorRange();

        if (!range) {
            range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
        }

        range.deleteContents();
        range.insertNode(node);

        if (withSpacer) {
            const spacer = document.createTextNode(ZERO_WIDTH_SPACE);

            node.after(spacer);
            range.setStart(spacer, spacer.length);
        } else {
            range.setStartAfter(node);
        }

        range.collapse(true);

        setSelection(range);
        changed();
    }

    // Wrap the selected content in `span`. `prepare` can clean the
    // extracted fragment first (for example to drop nested colors).
    function wrapSelection(span, prepare) {
        focusEditor();

        const range = getEditorRange();

        if (!range || range.collapsed) return;

        const fragment = range.extractContents();

        if (prepare) {
            prepare(fragment);
        }

        span.appendChild(fragment);
        range.insertNode(span);

        // Drop empty spans left behind and merge split text nodes.
        editor.querySelectorAll("span:empty").forEach(node => node.remove());
        editor.normalize();

        const selected = document.createRange();

        selected.selectNodeContents(span);

        setSelection(selected);
        changed();
    }

    /* --------------------------------------------------
       CARET OFFSETS (used by undo/redo)
    -------------------------------------------------- */

    function textOffset(node, offset) {
        const range = document.createRange();

        range.selectNodeContents(editor);
        range.setEnd(node, offset);

        return range.toString().length;
    }

    function getCaret() {
        const range = getEditorRange();

        if (!range) return null;

        return {
            start: textOffset(range.startContainer, range.startOffset),
            end: textOffset(range.endContainer, range.endOffset)
        };
    }

    function locateOffset(offset) {
        const walker = document.createTreeWalker(
            editor,
            NodeFilter.SHOW_TEXT
        );

        let remaining = offset;
        let node = walker.nextNode();

        while (node) {
            if (remaining <= node.length) {
                return [node, remaining];
            }

            remaining -= node.length;
            node = walker.nextNode();
        }

        return [editor, editor.childNodes.length];
    }

    function setCaret(caret) {
        editor.focus();

        if (!caret) return;

        const [startNode, startOffset] = locateOffset(caret.start);
        const [endNode, endOffset] = locateOffset(caret.end);
        const range = document.createRange();

        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);

        setSelection(range);
    }

    /* --------------------------------------------------
       FORMATTING
    -------------------------------------------------- */

    function applyCommand(command) {
        focusEditor();

        document.execCommand("styleWithCSS", false, true);
        document.execCommand(command, false, null);

        changed();
    }

    function clearNestedColors(fragment) {
        fragment.querySelectorAll("[style], [data-mc-color]").forEach(node => {
            node.style.removeProperty("color");
            node.removeAttribute("data-mc-color");

            if (!node.getAttribute("style")) {
                node.removeAttribute("style");
            }
        });
    }

    // `color` is either a #rrggbb value or a Minecraft color name.
    function applyColor(color) {
        if (!color) return;

        const span = document.createElement("span");
        const named = Object.hasOwn(MINECRAFT_COLORS, color);

        span.style.color = named ? MINECRAFT_COLORS[color] : color;

        if (named) {
            span.dataset.mcColor = color;
        }

        wrapSelection(span, clearNestedColors);
    }

    function updateToolbarState() {
        if (!getEditorRange()) return;

        commandButtons.forEach(button => {
            let active = false;

            try {
                active = document.queryCommandState(button.dataset.command);
            } catch {
                // Command state is not supported: leave the button off.
            }

            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });
    }

    // Keep track of selections even when the user interacts
    // with controls outside the editor.
    document.addEventListener("selectionchange", () => {
        saveSelection();
        updateToolbarState();
    });

    // Remember the selection before a toolbar control takes focus.
    $(".toolbar").addEventListener("pointerdown", saveSelection);

    $("#textColor").addEventListener("change", event => {
        applyColor(event.target.value);
    });

    $("#applyTextColor").addEventListener("click", () => {
        applyColor($("#textColor").value);
    });

    $("#namedColor").addEventListener("change", event => {
        applyColor(event.target.value);
        event.target.value = "";
    });

    commandButtons.forEach(button => {
        button.addEventListener("click", () => {
            applyCommand(button.dataset.command);
        });
    });

    $("#resetStyle").addEventListener("click", () => {
        focusEditor();

        document.execCommand("removeFormat");

        const selection = window.getSelection();

        if (selection.rangeCount) {
            editor.querySelectorAll("span:not([data-token])").forEach(node => {
                if (!selection.containsNode(node, true)) return;

                node.style.removeProperty("color");
                node.removeAttribute("data-mc-color");
                node.removeAttribute("data-obfuscated");

                if (!node.getAttribute("style")) {
                    node.removeAttribute("style");
                }

                if (!node.attributes.length) {
                    node.replaceWith(...node.childNodes);
                }
            });

            editor.normalize();
        }

        changed();
    });

    $("#obfuscate").addEventListener("click", () => {
        const span = document.createElement("span");

        span.dataset.obfuscated = "true";

        wrapSelection(span);
    });

    $("#undo").addEventListener("click", undo);
    $("#redo").addEventListener("click", redo);

    $("#selectAll").addEventListener("click", () => {
        editor.focus();

        const range = document.createRange();

        range.selectNodeContents(editor);

        setSelection(range);
    });

    /* --------------------------------------------------
       SYMBOL PICKER
    -------------------------------------------------- */

    Object.entries(SYMBOLS).forEach(([category, characters]) => {
        const container = $(`[data-symbols="${category}"]`);

        characters.forEach(character => {
            const button = document.createElement("button");

            button.type = "button";
            button.textContent = character;
            button.title = `insert ${character}`;

            // Keep the editor selection while the menu is used.
            button.addEventListener("mousedown", event => {
                event.preventDefault();
            });

            button.addEventListener("click", () => {
                insertNodeAtCaret(document.createTextNode(character));
                setSymbolMenu(false);
            });

            container.appendChild(button);
        });
    });

    function positionSymbolMenu() {
        const rect = symbolToggle.getBoundingClientRect();
        const menuWidth = symbolMenu.offsetWidth;
        const menuHeight = symbolMenu.offsetHeight;

        let left = rect.left;
        let top = rect.bottom + 6;

        // Keep the menu inside the horizontal viewport.
        left = Math.max(12, Math.min(left, window.innerWidth - menuWidth - 12));

        // Open upwards if there isn't enough room below.
        if (top + menuHeight > window.innerHeight - 12) {
            top = rect.top - menuHeight - 6;
        }

        // Final vertical boundary check.
        top = Math.max(12, Math.min(top, window.innerHeight - menuHeight - 12));

        symbolMenu.style.left = `${left}px`;
        symbolMenu.style.top = `${top}px`;
    }

    // One place that opens/closes the menu and keeps aria in sync.
    function setSymbolMenu(open) {
        symbolMenu.classList.toggle("open", open);
        symbolToggle.setAttribute("aria-expanded", String(open));

        if (open) {
            positionSymbolMenu();
        }
    }

    symbolToggle.addEventListener("click", () => {
        saveSelection();
        setSymbolMenu(!symbolMenu.classList.contains("open"));
    });

    // Close when clicking outside the button and menu.
    document.addEventListener("pointerdown", event => {
        if (
            !symbolMenu.contains(event.target) &&
            !symbolToggle.contains(event.target)
        ) {
            setSymbolMenu(false);
        }
    });

    // Keep the menu anchored to the button.
    function repositionSymbolMenu() {
        if (symbolMenu.classList.contains("open")) {
            positionSymbolMenu();
        }
    }

    window.addEventListener("resize", repositionSymbolMenu);
    window.addEventListener("scroll", repositionSymbolMenu, true);

    /* --------------------------------------------------
       COMPONENT DEFINITIONS
       One entry per component type: modal form, chip label,
       required fields and the JSON it produces.
    -------------------------------------------------- */

    function addField(key, label, placeholder = "", value = "", wide = false) {
        const wrapper = document.createElement("div");

        wrapper.className = wide ? "field wide" : "field";

        const labelElement = document.createElement("label");
        const input = document.createElement("input");

        input.id = `field-${key}`;
        input.dataset.key = key;
        input.placeholder = placeholder;
        input.value = value;

        labelElement.htmlFor = input.id;
        labelElement.textContent = label;

        wrapper.append(labelElement, input);

        return wrapper;
    }

    function addSelect(key, label, options, value) {
        const wrapper = document.createElement("div");

        wrapper.className = "field";

        const labelElement = document.createElement("label");
        const select = document.createElement("select");

        select.id = `field-${key}`;
        select.dataset.key = key;

        options.forEach(option => {
            const element = document.createElement("option");

            element.value = option;
            element.textContent = option;
            element.selected = option === value;

            select.appendChild(element);
        });

        labelElement.htmlFor = select.id;
        labelElement.textContent = label;

        wrapper.append(labelElement, select);

        return wrapper;
    }

    const COMPONENTS = {
        keybind: {
            description: "Insert a keyboard binding component.",
            required: ["keybind"],
            label: data => `⌨ ${data.keybind}`,
            fields: data => [
                addField(
                    "keybind", "Keybind identifier",
                    "key.jump", data.keybind || "key.jump", true
                )
            ],
            toJson: data => ({ keybind: data.keybind })
        },

        selector: {
            description: "Display the result of an entity selector.",
            required: ["selector"],
            label: data => `◎ ${data.selector}`,
            fields: data => [
                addField(
                    "selector", "Entity selector",
                    "@p", data.selector || "@p", true
                ),
                addField(
                    "separator", "Separator JSON (optional)",
                    '{"text":", "}', data.separator || "", true
                )
            ],
            toJson: data => {
                const component = { selector: data.selector };

                if (data.separator) {
                    component.separator = JSON.parse(data.separator);
                }

                return component;
            }
        },

        score: {
            description: "Display a scoreboard value.",
            required: ["name", "objective"],
            label: data => `▤ ${data.name} · ${data.objective}`,
            fields: data => [
                addField("name", "Score holder", "@p", data.name || "@p"),
                addField(
                    "objective", "Objective",
                    "kills", data.objective || "kills"
                ),
                addField("value", "Override value", "", data.value || "")
            ],
            toJson: data => {
                const component = {
                    score: { name: data.name, objective: data.objective }
                };

                if (data.value) {
                    component.score.value = data.value;
                }

                return component;
            }
        },

        translate: {
            description: "Insert a translation component.",
            required: ["translate"],
            label: data => `文 ${data.translate}`,
            fields: data => [
                addField(
                    "translate", "Translation key",
                    "chat.type.text", data.translate || "chat.type.text", true
                ),
                addField(
                    "fallback", "Fallback text",
                    "", data.fallback || "", true
                ),
                addField(
                    "with", "Arguments JSON array",
                    '["player"]', data.with || "", true
                )
            ],
            toJson: data => {
                const component = { translate: data.translate };

                if (data.fallback) {
                    component.fallback = data.fallback;
                }

                if (data.with) {
                    component.with = JSON.parse(data.with);
                }

                return component;
            }
        },

        nbt: {
            description: "Display an NBT value.",
            required: ["nbt", "target"],
            label: data => `◇ ${data.nbt} (${data.source})`,
            fields: data => {
                const source = data.source || "entity";

                return [
                    addField(
                        "nbt", "NBT path",
                        "Inventory", data.nbt || "Inventory", true
                    ),
                    addSelect(
                        "source", "Source",
                        Object.keys(NBT_TARGETS), source
                    ),
                    addField(
                        "target", "Source target",
                        NBT_TARGETS[source].placeholder,
                        data.target ?? NBT_TARGETS[source].value
                    ),
                    addSelect(
                        "interpret", "Interpret",
                        ["false", "true"], data.interpret || "false"
                    )
                ];
            },
            toJson: data => {
                const component = {
                    nbt: data.nbt,
                    [data.source || "entity"]: data.target
                };

                if (data.interpret === "true") {
                    component.interpret = true;
                }

                return component;
            }
        }
    };

    function validateComponent(definition, data) {
        const missing = definition.required.filter(key => !data[key]);

        if (missing.length) {
            return `Required: ${missing.join(", ")}.`;
        }

        try {
            if (data.with && !Array.isArray(JSON.parse(data.with))) {
                return "Arguments must be a JSON array.";
            }

            if (data.separator) {
                JSON.parse(data.separator);
            }
        } catch {
            return "One of the JSON fields is invalid.";
        }

        return "";
    }

    /* --------------------------------------------------
       COMPONENT MODAL
    -------------------------------------------------- */

    function isModalOpen() {
        return modalBackdrop.classList.contains("open");
    }

    function showModalError(message) {
        modalError.textContent = message;
        modalError.hidden = !message;
    }

    // Switching the NBT source swaps the target default, unless
    // the user already typed something else.
    function linkNbtSource() {
        const source = modalFields.querySelector('[data-key="source"]');
        const target = modalFields.querySelector('[data-key="target"]');

        if (!source || !target) return;

        let previous = source.value;

        source.addEventListener("change", () => {
            if (target.value === NBT_TARGETS[previous].value) {
                target.value = NBT_TARGETS[source.value].value;
            }

            target.placeholder = NBT_TARGETS[source.value].placeholder;
            previous = source.value;
        });
    }

    function openModal(type, token = null) {
        saveSelection();

        modalType = type;
        editingToken = token;
        modalOpener = document.activeElement;

        const definition = COMPONENTS[type];
        const data = token
            ? JSON.parse(token.dataset.data || "{}")
            : {};

        modalFields.replaceChildren(...definition.fields(data));
        linkNbtSource();
        showModalError("");

        $("#modalTitle").textContent = `${token ? "Edit" : "Insert"} ${type}`;
        $("#modalDescription").textContent = definition.description;
        $("#confirmModal").textContent =
            token ? "save component" : "insert component";

        modalBackdrop.classList.add("open");

        modalFields.querySelector("input, select").focus();
    }

    function closeModal({ restoreFocus = true } = {}) {
        modalBackdrop.classList.remove("open");

        if (restoreFocus && modalOpener) {
            modalOpener.focus();
        }

        modalOpener = null;
    }

    function confirmModal() {
        const definition = COMPONENTS[modalType];
        const data = {};

        modalFields.querySelectorAll("[data-key]").forEach(input => {
            data[input.dataset.key] = input.value.trim();
        });

        const error = validateComponent(definition, data);

        if (error) {
            showModalError(error);
            return;
        }

        const chip = editingToken || document.createElement("span");

        chip.dataset.token = modalType;
        chip.dataset.data = JSON.stringify(data);
        chip.contentEditable = "false";
        chip.tabIndex = 0;
        chip.setAttribute("role", "button");
        chip.title = "click to edit component";
        chip.textContent = definition.label(data);

        if (editingToken) {
            closeModal();
            changed();
        } else {
            insertNodeAtCaret(chip, true);
            closeModal({ restoreFocus: false });
        }
    }

    $("#insertComponent").addEventListener("click", () => {
        openModal($("#componentType").value);
    });

    $("#cancelModal").addEventListener("click", () => closeModal());
    $("#confirmModal").addEventListener("click", confirmModal);

    modalBackdrop.addEventListener("click", event => {
        if (event.target === modalBackdrop) {
            closeModal();
        }
    });

    // Enter submits; Tab stays inside the dialog.
    modalBackdrop.addEventListener("keydown", event => {
        if (event.key === "Enter" && event.target.tagName === "INPUT") {
            event.preventDefault();
            confirmModal();
            return;
        }

        if (event.key !== "Tab") return;

        const focusable = [
            ...modalBackdrop.querySelectorAll("input, select, button")
        ];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        if (isModalOpen()) {
            closeModal();
        }

        if (symbolMenu.classList.contains("open")) {
            setSymbolMenu(false);
            symbolToggle.focus();
        }
    });

    editor.addEventListener("click", event => {
        const token = event.target.closest("[data-token]");

        if (token) {
            openModal(token.dataset.token, token);
        }
    });

    /* --------------------------------------------------
       SERIALIZATION
    -------------------------------------------------- */

    function normalizeColor(color) {
        const match = color.match(/\d+/g);

        if (!match || match.length < 3) {
            return color;
        }

        return "#" + match
            .slice(0, 3)
            .map(value => Number(value).toString(16).padStart(2, "0"))
            .join("");
    }

    function tokenToComponent(node) {
        const definition = COMPONENTS[node.dataset.token];

        if (!definition) return null;

        return definition.toJson(JSON.parse(node.dataset.data || "{}"));
    }

    function setFlag(target, key, on) {
        if (on) {
            target[key] = true;
        } else {
            delete target[key];
        }
    }

    // The output is a flat array, so each fragment carries its full
    // style. Bold and italic can be switched off by a nested span;
    // underline and strikethrough only add up, like in CSS.
    function inheritStyles(element, inherited) {
        const style = element.style;
        const tag = element.tagName;
        const next = { ...inherited };

        if (style.fontWeight) {
            setFlag(
                next,
                "bold",
                style.fontWeight === "bold" ||
                Number.parseInt(style.fontWeight, 10) >= 600
            );
        } else if (tag === "B" || tag === "STRONG") {
            next.bold = true;
        }

        if (style.fontStyle) {
            setFlag(
                next,
                "italic",
                style.fontStyle === "italic" || style.fontStyle === "oblique"
            );
        } else if (tag === "I" || tag === "EM") {
            next.italic = true;
        }

        const decoration =
            `${style.textDecoration} ${style.textDecorationLine}`;

        if (tag === "U" || decoration.includes("underline")) {
            next.underlined = true;
        }

        if (
            tag === "S" ||
            tag === "STRIKE" ||
            decoration.includes("line-through")
        ) {
            next.strikethrough = true;
        }

        if (element.dataset.mcColor) {
            next.color = element.dataset.mcColor;
        } else if (style.color) {
            next.color = normalizeColor(style.color);
        }

        if (element.dataset.obfuscated === "true") {
            next.obfuscated = true;
        }

        return next;
    }

    function serializeNode(node, inherited = {}, result = []) {
        for (const child of node.childNodes) {

            if (child.nodeType === Node.TEXT_NODE) {
                const text = child.nodeValue
                    .replaceAll(ZERO_WIDTH_SPACE, "")
                    .replaceAll(" ", " ");

                if (text) {
                    result.push({ text, ...inherited });
                }

                continue;
            }

            if (child.nodeType !== Node.ELEMENT_NODE) {
                continue;
            }

            if (child.dataset.token) {
                const component = tokenToComponent(child);

                if (component) {
                    result.push({ ...component, ...inherited });
                }

                continue;
            }

            if (child.tagName === "BR") {
                result.push({ text: "\n", ...inherited });
                continue;
            }

            const start = result.length;

            serializeNode(child, inheritStyles(child, inherited), result);

            // Block elements represent line breaks between paragraphs,
            // not after the final paragraph.
            if (
                (child.tagName === "DIV" || child.tagName === "P") &&
                child.nextSibling &&
                result.length > start
            ) {
                const last = result[result.length - 1];

                if (
                    last.text !== undefined &&
                    !last.text.endsWith("\n")
                ) {
                    result.push({ text: "\n", ...inherited });
                }
            }
        }

        return result;
    }

    const STYLE_KEYS = [
        "color",
        "bold",
        "italic",
        "underlined",
        "strikethrough",
        "obfuscated"
    ];

    function mergeComponents(components) {
        const result = [];

        for (const component of components) {
            const previous = result[result.length - 1];

            const canMerge =
                component.text !== undefined &&
                previous?.text !== undefined &&
                STYLE_KEYS.every(key =>
                    (component[key] ?? null) === (previous[key] ?? null)
                );

            if (canMerge) {
                previous.text += component.text;
            } else {
                result.push({ ...component });
            }
        }

        return result;
    }

    /*
     * OUTPUT CONTRACT:
     *
     * Every generated array begins with exactly {"text":""},
     * and the user's actual content follows it.
     */
    function getComponents() {
        return [
            { text: "" },
            ...mergeComponents(serializeNode(editor))
        ];
    }

    /* --------------------------------------------------
       PREVIEW
    -------------------------------------------------- */

    function resolveColor(color) {
        return Object.hasOwn(MINECRAFT_COLORS, color)
            ? MINECRAFT_COLORS[color]
            : color;
    }

    function previewText(component) {
        if (component.text !== undefined) return component.text;
        if (component.keybind) return `[${component.keybind}]`;
        if (component.selector) return component.selector;

        if (component.score) {
            return `${component.score.name}:${component.score.objective}`;
        }

        if (component.translate) {
            return component.fallback || component.translate;
        }

        if (component.nbt) return `[NBT: ${component.nbt}]`;

        return "";
    }

    function renderPreviewSpan(component) {
        const span = document.createElement("span");
        const decorations = [];

        span.textContent = previewText(component);

        if (component.color) {
            span.style.color = resolveColor(component.color);
        }

        if (component.bold) {
            span.style.fontWeight = "700";
        }

        if (component.italic) {
            span.style.fontStyle = "italic";
        }

        if (component.underlined) {
            decorations.push("underline");
        }

        if (component.strikethrough) {
            decorations.push("line-through");
        }

        span.style.textDecoration = decorations.join(" ");

        return span;
    }

    function updatePreview(components) {
        preview.replaceChildren(...components.map(renderPreviewSpan));
    }

    /* --------------------------------------------------
       JSON OUTPUT
    -------------------------------------------------- */

    function updateOutput() {
        try {
            const components = getComponents();

            // JSON.stringify does not append a newline, and neither
            // should anything built from it.
            const compact = JSON.stringify(components);
            const display = pretty
                ? JSON.stringify(components, null, 2)
                : compact;

            lastOutput = { display, compact };
            output.textContent = display;

            setStatus(`${compact.length} chars (compact)`);
            updatePreview(components);

        } catch (error) {
            lastOutput = null;
            output.textContent = `Invalid component: ${error.message}`;

            setStatus("component error", true);
        }
    }

    /* --------------------------------------------------
       UNDO / REDO
    -------------------------------------------------- */

    function saveHistory() {
        const html = editor.innerHTML;

        if (undoStack[undoIndex]?.html === html) {
            return;
        }

        undoStack = undoStack.slice(0, undoIndex + 1);
        undoStack.push({ html, caret: getCaret() });

        if (undoStack.length > HISTORY_LIMIT) {
            undoStack.shift();
        }

        undoIndex = undoStack.length - 1;
    }

    function restoreHistory(index) {
        if (index < 0 || index >= undoStack.length) {
            return;
        }

        undoIndex = index;

        editor.innerHTML = undoStack[index].html;
        setCaret(undoStack[index].caret);

        updateOutput();
    }

    function undo() {
        restoreHistory(undoIndex - 1);
    }

    function redo() {
        restoreHistory(undoIndex + 1);
    }

    function changed() {
        updateOutput();
        saveHistory();
    }

    editor.addEventListener("input", () => {
        // Browsers leave a lone <br> behind when the editor is
        // emptied, which would hide the placeholder.
        if (editor.innerHTML === "<br>") {
            editor.replaceChildren();
        }

        changed();
    });

    // Keyboard shortcuts only apply inside the editor, so undo in
    // other inputs (like the color name) keeps working natively.
    editor.addEventListener("keydown", event => {
        const token = event.target.closest("[data-token]");

        if (token && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            openModal(token.dataset.token, token);
            return;
        }

        if (!event.ctrlKey && !event.metaKey) return;

        const key = event.key.toLowerCase();

        if ((key === "z" && event.shiftKey) || key === "y") {
            event.preventDefault();
            redo();
        } else if (key === "z") {
            event.preventDefault();
            undo();
        }
    });

    // Undo/redo from menus or touch keyboards.
    editor.addEventListener("beforeinput", event => {
        if (event.inputType === "historyUndo") {
            event.preventDefault();
            undo();
        } else if (event.inputType === "historyRedo") {
            event.preventDefault();
            redo();
        }
    });

    // Paste as plain text so foreign HTML never enters the editor.
    editor.addEventListener("paste", event => {
        event.preventDefault();

        const text = event.clipboardData
            .getData("text/plain")
            .replace(/\r\n?/g, "\n");

        if (text) {
            insertNodeAtCaret(document.createTextNode(text));
        }
    });

    /* --------------------------------------------------
       COLOR PALETTE
    -------------------------------------------------- */

    function syncColor(source) {
        const value = source.value.trim();

        if (source === $("#colorHex")) {
            source.setAttribute("aria-invalid", String(!validHex(value)));
        }

        if (!validHex(value)) {
            return;
        }

        const hex = value.toLowerCase();

        $("#colorHex").value = hex;
        $("#paletteColor").value = hex;

        $("#colorPreview").style.background = hex;
        $("#colorPreviewHex").textContent = hex.toUpperCase();
    }

    $("#paletteColor").addEventListener("input", () => {
        syncColor($("#paletteColor"));
    });

    $("#colorHex").addEventListener("input", () => {
        syncColor($("#colorHex"));
    });

    function removeSwatch(index) {
        const [removed] = palette.splice(index, 1);

        savePalette();
        drawPalette();

        flashStatus(`removed "${removed.name}" from the palette`);
    }

    function drawPalette() {
        const container = $("#palette");

        container.replaceChildren();

        palette.forEach((color, index) => {
            const swatch = document.createElement("button");

            swatch.type = "button";
            swatch.className = "swatch";
            swatch.style.background = color.hex;
            swatch.title = `${color.name} · ${color.hex}`;
            swatch.setAttribute("aria-label", `${color.name} ${color.hex}`);

            swatch.addEventListener("click", () => {
                $("#textColor").value = color.hex;
                applyColor(color.hex);
            });

            // Right-click or Delete removes a palette entry.
            swatch.addEventListener("contextmenu", event => {
                event.preventDefault();
                removeSwatch(index);
            });

            swatch.addEventListener("keydown", event => {
                if (event.key === "Delete" || event.key === "Backspace") {
                    event.preventDefault();
                    removeSwatch(index);
                }
            });

            container.appendChild(swatch);
        });
    }

    $("#addColor").addEventListener("click", () => {
        const hex = $("#colorHex").value.trim();

        if (!validHex(hex)) {
            flashStatus("enter a valid hex color, such as #a7d7bd", true);
            return;
        }

        palette.push({
            name: $("#colorName").value.trim() || "custom",
            hex: hex.toLowerCase()
        });

        savePalette();
        drawPalette();
    });

    function downloadFile(filename, text, type) {
        const blob = new Blob([text], { type });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = filename;
        link.click();

        setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    $("#exportPalette").addEventListener("click", () => {
        downloadFile(
            "glyph-palette.json",
            JSON.stringify(palette, null, 2),
            "application/json"
        );
    });

    $("#importPalette").addEventListener("click", () => {
        $("#paletteFile").click();
    });

    $("#paletteFile").addEventListener("change", async event => {
        const file = event.target.files[0];

        if (!file) return;

        try {
            const imported = JSON.parse(await file.text());

            if (!Array.isArray(imported) || !imported.every(isValidSwatch)) {
                throw new Error("Invalid palette");
            }

            palette = imported;

            savePalette();
            drawPalette();

            flashStatus("palette imported");
        } catch {
            flashStatus("invalid palette file", true);
        }

        event.target.value = "";
    });

    /* --------------------------------------------------
       OUTPUT CONTROLS
    -------------------------------------------------- */

    async function copyText(text, label) {
        if (text === null) {
            flashStatus("nothing to copy: fix the component error", true);
            return;
        }

        try {
            await navigator.clipboard.writeText(text);
            flashStatus(`copied ${label}`);
        } catch {
            flashStatus("copy failed: clipboard is not available", true);
        }
    }

    $("#togglePretty").addEventListener("click", () => {
        pretty = !pretty;

        $("#togglePretty").textContent = pretty ? "compact" : "pretty";

        updateOutput();
    });

    $("#copyJson").addEventListener("click", () => {
        copyText(lastOutput ? lastOutput.display : null, "JSON");
    });

    // A command must be a single line, so it always uses compact JSON.
    $("#copyCommand").addEventListener("click", () => {
        copyText(
            lastOutput ? `/tellraw @a ${lastOutput.compact}` : null,
            "command"
        );
    });

    $("#downloadJson").addEventListener("click", () => {
        if (!lastOutput) {
            flashStatus("nothing to download: fix the component error", true);
            return;
        }

        downloadFile(
            "minecraft-text.json",
            lastOutput.display,
            "application/json"
        );
    });

    $("#clear").addEventListener("click", () => {
        savedRange = null;

        editor.replaceChildren();
        changed();
        editor.focus();
    });

    /* --------------------------------------------------
       INITIALIZATION
    -------------------------------------------------- */

    drawPalette();

    syncColor($("#colorHex"));

    editor.textContent = "Welcome, adventurer!";

    saveHistory();
    updateOutput();

})();
