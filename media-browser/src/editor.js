/* Local zero-CDN Smart Text & Code Editor for Cockpit Media Browser v2.3 */
import { t } from "./i18n.js";

const HIGHLIGHT_AUTO_MAX_BYTES = 250 * 1024;
const HIGHLIGHT_HARD_MAX_BYTES = 512 * 1024;
const GUTTER_HARD_MAX_BYTES = 1024 * 1024;
const GUTTER_HARD_MAX_LINES = 15000;
const ADAPTIVE_DEBOUNCE_BYTES = 100 * 1024;
const FIND_MAX_MATCHES = 5000;

function countLinesUpTo(str, endIdx) {
  let count = 1;
  let pos = 0;
  const limit = endIdx == null ? str.length : Math.min(endIdx, str.length);
  while (pos < limit) {
    const nl = str.indexOf("\n", pos);
    if (nl === -1 || nl >= limit) break;
    count += 1;
    pos = nl + 1;
  }
  return count;
}

const EXT_LANG = {
  ".json": "json",
  ".js": "js", ".mjs": "js", ".cjs": "js", ".jsx": "js",
  ".ts": "js", ".tsx": "js",
  ".py": "py",
  ".php": "php",
  ".html": "html", ".htm": "html", ".xml": "html", ".svg": "html",
  ".css": "css", ".scss": "css", ".less": "css",
  ".sql": "sql",
  ".sh": "sh", ".bash": "sh", ".zsh": "sh",
  ".md": "md", ".markdown": "md",
  ".yml": "yaml", ".yaml": "yaml", ".toml": "yaml", ".ini": "yaml",
  ".cfg": "yaml", ".conf": "yaml", ".env": "yaml", ".service": "yaml",
};

const LANG_LABEL = {
  json: "JSON", js: "JS/TS", py: "Python", php: "PHP",
  html: "HTML/XML", css: "CSS", sql: "SQL", sh: "Bash",
  md: "Markdown", yaml: "Config/YAML", plain: "Texto",
};

const KW_JS = /\b(async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|yield)\b/;
const KW_PY = /\b(and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/;
const KW_PHP = /\b(abstract|and|array|as|break|case|catch|class|clone|const|continue|declare|default|die|echo|else|elseif|empty|endif|enum|exit|extends|false|final|finally|fn|for|foreach|function|global|if|implements|include|include_once|interface|isset|match|namespace|new|null|or|print|private|protected|public|readonly|require|require_once|return|static|switch|throw|trait|true|try|unset|use|var|while|xor|yield)\b/;
const KW_SQL = /\b(SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|ON|GROUP|BY|ORDER|ASC|DESC|LIMIT|OFFSET|WITH|AS|CASE|WHEN|THEN|ELSE|END|AND|OR|NOT|IN|IS|NULL|LIKE|BETWEEN|HAVING|UNION|ALL|DISTINCT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|INDEX|VIEW|COUNT|SUM|AVG|MIN|MAX|ROUND|COALESCE|DATE_FORMAT|TRUE|FALSE)\b/i;
const KW_SH = /\b(if|then|elif|else|fi|for|while|until|do|done|case|esac|function|return|exit|export|local|readonly|source|echo|printf|cd|ls|mkdir|rm|cp|mv|chmod|grep|sed|awk|cat|curl|python3|systemctl|true|false)\b/;

function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function wrapSpan(cls, text) {
  return `<span class="tok-${cls}">${escapeHtml(text)}</span>`;
}

function highlightWithPattern(code, regex, classify) {
  let out = "";
  let last = 0;
  regex.lastIndex = 0;
  let m;
  while ((m = regex.exec(code)) !== null) {
    if (m.index > last) {
      out += escapeHtml(code.slice(last, m.index));
    }
    const cls = classify(m[0], m);
    out += cls ? wrapSpan(cls, m[0]) : escapeHtml(m[0]);
    last = m.index + m[0].length;
    if (m[0].length === 0) regex.lastIndex += 1;
  }
  if (last < code.length) {
    out += escapeHtml(code.slice(last));
  }
  return out;
}

const RE_JSON = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const RE_JS = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|yield)\b|\b\d+(?:\.\d+)?\b)/g;
const RE_PY = /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[A-Za-z_]\w*|\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b|\b\d+(?:\.\d+)?\b)/g;
const RE_PHP = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$[A-Za-z_]\w*|<\?php|<\?=|\?>|\b(?:abstract|and|array|as|break|case|catch|class|clone|const|continue|declare|default|die|echo|else|elseif|empty|endif|enum|exit|extends|false|final|finally|fn|for|foreach|function|global|if|implements|include|include_once|interface|isset|match|namespace|new|null|or|print|private|protected|public|readonly|require|require_once|return|static|switch|throw|trait|true|try|unset|use|var|while|xor|yield)\b|\b\d+(?:\.\d+)?\b)/g;
const RE_SQL = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\b(?:SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|ON|GROUP|BY|ORDER|ASC|DESC|LIMIT|OFFSET|WITH|AS|CASE|WHEN|THEN|ELSE|END|AND|OR|NOT|IN|IS|NULL|LIKE|BETWEEN|HAVING|UNION|ALL|DISTINCT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|INDEX|VIEW|COUNT|SUM|AVG|MIN|MAX|ROUND|COALESCE|DATE_FORMAT|TRUE|FALSE)\b|\b\d+(?:\.\d+)?\b)/gi;
const RE_SH = /(#[^\n]*|"(?:\\.|[^"\\])*"|'[^']*'|\$\{?[A-Za-z_][\w]*\}?|\b(?:if|then|elif|else|fi|for|while|until|do|done|case|esac|function|return|exit|export|local|readonly|source|echo|printf|cd|ls|mkdir|rm|cp|mv|chmod|grep|sed|awk|cat|curl|python3|systemctl|true|false)\b|\b\d+\b)/g;
const RE_HTML = /(<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*|\/?>|[A-Za-z_:][\w:.-]*(?=\s*=)|"(?:[^"]*)"|'(?:[^']*)')/g;
const RE_CSS = /(\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[0-9a-fA-F]{3,8}\b|[.#]?[A-Za-z_-][\w-]*(?=\s*:)|@[A-Za-z-]+|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|fr)?\b)/g;
const RE_YAML = /(#[^\n]*|\[[^\n\]]+\]|^\s*[A-Za-z0-9_.-]+(?=\s*[:=])|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:true|false|null|yes|no)\b|\b\d+(?:\.\d+)?\b)/gm;
const RE_MD = /(^#{1,6}\s[^\n]*|`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]+\)|^\s*[-*]\s)/gm;

function highlightCode(code, lang) {
  if (!code) return "";
  switch (lang) {
    case "json":
      return highlightWithPattern(code, RE_JSON, (tok, m) => {
        if (m[1]) return m[2] ? "key" : "str";
        if (m[3]) return "kw";
        return "num";
      });
    case "js":
      return highlightWithPattern(code, RE_JS, (tok) => {
        if (tok.startsWith("//") || tok.startsWith("/*")) return "cmt";
        if (tok[0] === '"' || tok[0] === "'" || tok[0] === "`") return "str";
        if (KW_JS.test(tok)) return "kw";
        return "num";
      });
    case "py":
      return highlightWithPattern(code, RE_PY, (tok) => {
        if (tok.startsWith("#")) return "cmt";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        if (tok[0] === "@") return "attr";
        if (KW_PY.test(tok)) return "kw";
        return "num";
      });
    case "php":
      return highlightWithPattern(code, RE_PHP, (tok) => {
        if (tok.startsWith("//") || tok.startsWith("#") || tok.startsWith("/*")) return "cmt";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        if (tok[0] === "$") return "var";
        if (tok.startsWith("<?") || tok === "?>") return "tag";
        if (KW_PHP.test(tok)) return "kw";
        return "num";
      });
    case "sql":
      return highlightWithPattern(code, RE_SQL, (tok) => {
        if (tok.startsWith("--") || tok.startsWith("/*")) return "cmt";
        if (tok[0] === "'") return "str";
        if (KW_SQL.test(tok)) return "kw";
        return "num";
      });
    case "sh":
      return highlightWithPattern(code, RE_SH, (tok) => {
        if (tok.startsWith("#")) return "cmt";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        if (tok[0] === "$") return "var";
        if (KW_SH.test(tok)) return "kw";
        return "num";
      });
    case "html":
      return highlightWithPattern(code, RE_HTML, (tok) => {
        if (tok.startsWith("<!--")) return "cmt";
        if (tok.startsWith("<") || tok === ">" || tok === "/>") return "tag";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        return "attr";
      });
    case "css":
      return highlightWithPattern(code, RE_CSS, (tok) => {
        if (tok.startsWith("/*")) return "cmt";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        if (tok[0] === "@") return "kw";
        if (tok[0] === "#" && /^#[0-9a-fA-F]{3,8}$/.test(tok)) return "num";
        if (/^\d/.test(tok)) return "num";
        return "attr";
      });
    case "yaml":
      return highlightWithPattern(code, RE_YAML, (tok) => {
        if (tok.startsWith("#")) return "cmt";
        if (tok[0] === "[" && tok.endsWith("]")) return "tag";
        if (tok[0] === '"' || tok[0] === "'") return "str";
        if (/^(true|false|null|yes|no)$/i.test(tok)) return "kw";
        if (/^\d/.test(tok)) return "num";
        return "key";
      });
    case "md":
      return highlightWithPattern(code, RE_MD, (tok) => {
        if (tok.startsWith("#")) return "tag";
        if (tok.startsWith("`")) return "str";
        if (tok.startsWith("**")) return "kw";
        if (tok.startsWith("[")) return "attr";
        return "num";
      });
    default:
      return escapeHtml(code);
  }
}

export function detectLanguage(filePath) {
  const lower = (filePath || "").toLowerCase();
  const name = lower.split("/").pop() || "";
  if (name === "dockerfile") return "sh";
  if (name === ".env" || name.startsWith(".env.")) return "yaml";
  const dot = name.lastIndexOf(".");
  if (dot >= 0) {
    const ext = name.slice(dot);
    if (EXT_LANG[ext]) return EXT_LANG[ext];
  }
  return "plain";
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class SmartEditor {
  constructor(opts) {
    this.container = opts.container;
    this.filePath = opts.filePath;
    this.lang = detectLanguage(opts.filePath);
    this.savedContent = opts.initialContent ?? "";
    this.size = opts.size ?? this.savedContent.length;
    this.truncated = Boolean(opts.truncated);
    this.binaryWarning = Boolean(opts.binaryWarning);
    this.writable = opts.writable !== false;
    this.onSave = opts.onSave || (async () => ({ ok: false }));
    this.onReload = opts.onReload || (async () => ({ ok: false }));
    this.onDirtyChange = opts.onDirtyChange || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.confirmDiscard = opts.confirmDiscard || ((_msg, onOk) => onOk());

    this.highlightEnabled = this.size <= HIGHLIGHT_AUTO_MAX_BYTES && this.lang !== "plain";
    this.wordWrap = false;
    this.highBufferMode = this.size > GUTTER_HARD_MAX_BYTES || countLinesUpTo(this.savedContent) > GUTTER_HARD_MAX_LINES;
    this.saving = false;
    this.dirty = false;
    this.matches = [];
    this.matchCursor = -1;
    this.findTruncated = false;
    this._hlTimer = null;
    this._statusTimer = null;
    this._findTimer = null;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._render();
    this._updateAll();
  }

  _render() {
    this.root = document.createElement("div");
    this.root.className = "smart-editor";

    // Toolbar
    const tb = document.createElement("div");
    tb.className = "se-toolbar";

    this.btnSave = this._makeBtn(t("ed_save"), "btn btn-sm btn-primary", () => this.save());
    this.btnSave.disabled = !this.writable || this.truncated;
    this.btnFind = this._makeBtn(t("ed_find"), "btn btn-sm", () => this.openSearch(false));
    this.btnReplace = this._makeBtn(t("ed_replace"), "btn btn-sm", () => this.openSearch(true));
    this.btnReload = this._makeBtn(t("ed_reload"), "btn btn-sm", () => this.reload());

    this.btnHighlight = this._makeBtn(t("ed_highlight"), `btn btn-sm${this.highlightEnabled ? " active" : ""}`, () => {
      if (!this.highlightEnabled && this.textarea.value.length > HIGHLIGHT_HARD_MAX_BYTES) {
        this.onToast(t("ed_hl_disabled"));
        return;
      }
      this.highlightEnabled = !this.highlightEnabled;
      this.btnHighlight.classList.toggle("active", this.highlightEnabled);
      this._applyWrapAndHighlight();
    });

    this.btnWrap = this._makeBtn(t("ed_wrap"), "btn btn-sm", () => {
      this.wordWrap = !this.wordWrap;
      this.btnWrap.classList.toggle("active", this.wordWrap);
      this._applyWrapAndHighlight();
    });

    tb.append(this.btnSave, this.btnFind, this.btnReplace, this.btnReload, this.btnHighlight, this.btnWrap);

    if (this.lang === "json") {
      this.btnFormatJson = this._makeBtn(t("ed_format_json"), "btn btn-sm", () => this.formatJson());
      tb.append(this.btnFormatJson);
    }

    this.noticeEl = document.createElement("span");
    this.noticeEl.className = "se-notice";
    if (this.binaryWarning) {
      this.noticeEl.textContent = t("ed_warn_binary");
    } else if (this.truncated) {
      this.noticeEl.textContent = t("ed_warn_truncated");
    } else if (!this.writable) {
      this.noticeEl.textContent = t("ed_readonly");
    }
    tb.appendChild(this.noticeEl);

    // Search/Replace bar
    this.findBar = document.createElement("div");
    this.findBar.className = "se-findbar hidden";

    this.findInput = document.createElement("input");
    this.findInput.type = "search";
    this.findInput.className = "se-input";
    this.findInput.placeholder = t("ed_find_ph");
    this.findInput.addEventListener("input", () => this._scheduleFind());
    this.findInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        this._stepFind(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        this.findBar.classList.add("hidden");
        this.textarea.focus();
      }
    });

    this.caseLabel = document.createElement("label");
    this.caseLabel.className = "se-case";
    this.caseCb = document.createElement("input");
    this.caseCb.type = "checkbox";
    this.caseCb.addEventListener("change", () => this._runFind(false));
    this.caseLabel.append(this.caseCb, document.createTextNode("Aa"));

    this.findCount = document.createElement("span");
    this.findCount.className = "se-find-count";
    this.findCount.textContent = "0/0";

    const btnPrev = this._makeBtn("↑", "btn btn-sm", () => this._stepFind(-1));
    const btnNext = this._makeBtn("↓", "btn btn-sm", () => this._stepFind(1));

    this.replaceInput = document.createElement("input");
    this.replaceInput.type = "text";
    this.replaceInput.className = "se-input";
    this.replaceInput.placeholder = t("ed_replace_ph");

    this.btnRep = this._makeBtn(t("ed_replace"), "btn btn-sm", () => this._replaceCurrent());
    this.btnRepAll = this._makeBtn(t("ed_replace_all"), "btn btn-sm", () => this._replaceAll());
    const btnCloseFind = this._makeBtn("✕", "btn btn-sm btn-ghost", () => {
      this.findBar.classList.add("hidden");
      this.textarea.focus();
    });

    this.findBar.append(
      this.findInput, this.caseLabel, this.findCount, btnPrev, btnNext,
      this.replaceInput, this.btnRep, this.btnRepAll, btnCloseFind
    );

    // Editor workspace
    const work = document.createElement("div");
    work.className = "se-work";

    this.gutter = document.createElement("div");
    this.gutter.className = "se-gutter";
    this.gutter.setAttribute("aria-hidden", "true");

    this.codeWrap = document.createElement("div");
    this.codeWrap.className = "se-code-wrap";

    this.pre = document.createElement("pre");
    this.pre.className = "se-highlight";
    this.pre.setAttribute("aria-hidden", "true");
    this.code = document.createElement("code");
    this.pre.appendChild(this.code);

    this.textarea = document.createElement("textarea");
    this.textarea.className = "se-textarea";
    this.textarea.spellcheck = false;
    this.textarea.autocapitalize = "off";
    this.textarea.autocomplete = "off";
    this.textarea.value = this.savedContent;
    if (this.truncated || !this.writable) {
      this.textarea.readOnly = true;
    }

    this.textarea.addEventListener("input", () => {
      this._setDirty(this.textarea.value !== this.savedContent);
      this._updateAll();
      if (!this.findBar.classList.contains("hidden")) {
        this._scheduleFind();
      }
    });
    this.textarea.addEventListener("scroll", () => this._syncScroll());
    this.textarea.addEventListener("click", () => this._scheduleStatus());
    this.textarea.addEventListener("keyup", () => this._scheduleStatus());
    this.textarea.addEventListener("keydown", (ev) => this._handleEditorKeys(ev));

    this.codeWrap.append(this.pre, this.textarea);
    work.append(this.gutter, this.codeWrap);

    // Status bar
    const sb = document.createElement("div");
    sb.className = "se-statusbar";
    this.statusLeft = document.createElement("span");
    this.statusRight = document.createElement("span");
    sb.append(this.statusLeft, this.statusRight);

    this.root.append(tb, this.findBar, work, sb);
    this.container.innerHTML = "";
    this.container.appendChild(this.root);

    this.root.addEventListener("keydown", this._onKeyDown);
    this._applyWrapAndHighlight();
  }

  _makeBtn(label, className, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  _onKeyDown(ev) {
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;
    const key = ev.key.toLowerCase();
    if (key === "s") {
      ev.preventDefault();
      this.save();
    } else if (key === "f") {
      ev.preventDefault();
      this.openSearch(false);
    } else if (key === "h") {
      ev.preventDefault();
      this.openSearch(true);
    }
  }

  _handleEditorKeys(ev) {
    if (this.textarea.readOnly) return;
    const ta = this.textarea;
    if (ev.key === "Tab") {
      ev.preventDefault();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;
      const hasMulti = val.slice(start, end).includes("\n");

      if (!ev.shiftKey && !hasMulti) {
        ta.value = val.slice(0, start) + "  " + val.slice(end);
        ta.selectionStart = ta.selectionEnd = start + 2;
      } else {
        const block = val.slice(lineStart, end);
        const lines = block.split("\n");
        let deltaStart = 0;
        let deltaTotal = 0;
        const outLines = lines.map((ln, idx) => {
          if (ev.shiftKey) {
            if (ln.startsWith("  ")) {
              if (idx === 0) deltaStart = -2;
              deltaTotal -= 2;
              return ln.slice(2);
            }
            if (ln.startsWith("\t") || ln.startsWith(" ")) {
              if (idx === 0) deltaStart = -1;
              deltaTotal -= 1;
              return ln.slice(1);
            }
            return ln;
          }
          if (idx === 0) deltaStart = 2;
          deltaTotal += 2;
          return "  " + ln;
        });
        ta.value = val.slice(0, lineStart) + outLines.join("\n") + val.slice(end);
        ta.selectionStart = Math.max(lineStart, start + deltaStart);
        ta.selectionEnd = Math.max(ta.selectionStart, end + deltaTotal);
      }
      this._setDirty(ta.value !== this.savedContent);
      this._updateAll();
    } else if (ev.key === "Enter") {
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;
      const line = val.slice(lineStart, start);
      const indentMatch = line.match(/^[ \t]*/);
      const indent = indentMatch ? indentMatch[0] : "";
      const extra = /[{\[:]\s*$/.test(line) ? "  " : "";
      if (indent || extra) {
        ev.preventDefault();
        const insert = "\n" + indent + extra;
        ta.value = val.slice(0, start) + insert + val.slice(end);
        ta.selectionStart = ta.selectionEnd = start + insert.length;
        this._setDirty(ta.value !== this.savedContent);
        this._updateAll();
      }
    }
  }

  _applyWrapAndHighlight() {
    if (this.highlightEnabled && this.textarea.value.length > HIGHLIGHT_HARD_MAX_BYTES) {
      this.highlightEnabled = false;
      this.btnHighlight.classList.remove("active");
    }
    this.codeWrap.classList.toggle("wrap-on", this.wordWrap);
    this.codeWrap.classList.toggle("hl-off", !this.highlightEnabled);
    this.gutter.classList.toggle("hidden", this.wordWrap || this.highBufferMode);
    this._updateHighlight();
    this._syncScroll();
  }

  _syncScroll() {
    if (this.highlightEnabled) {
      this.pre.scrollTop = this.textarea.scrollTop;
      this.pre.scrollLeft = this.textarea.scrollLeft;
    }
    if (!this.wordWrap && !this.highBufferMode) {
      this.gutter.scrollTop = this.textarea.scrollTop;
    }
  }

  _updateHighlight() {
    if (!this.highlightEnabled) {
      this.code.textContent = "";
      return;
    }
    const text = this.textarea.value;
    if (text.length > HIGHLIGHT_HARD_MAX_BYTES) {
      this.highlightEnabled = false;
      this.btnHighlight.classList.remove("active");
      this.codeWrap.classList.add("hl-off");
      this.code.textContent = "";
      return;
    }
    this.code.innerHTML = highlightCode(text, this.lang) + (text.endsWith("\n") ? " " : "\n");
  }

  _updateGutter() {
    const val = this.textarea.value;
    if (val.length > GUTTER_HARD_MAX_BYTES) {
      if (!this.highBufferMode) {
        this.highBufferMode = true;
        this.gutter.classList.add("hidden");
        this.gutter.textContent = "";
      }
      return;
    }
    const lines = countLinesUpTo(val);
    if (lines > GUTTER_HARD_MAX_LINES) {
      if (!this.highBufferMode) {
        this.highBufferMode = true;
        this.gutter.classList.add("hidden");
        this.gutter.textContent = "";
      }
      return;
    }
    if (this.highBufferMode) {
      this.highBufferMode = false;
      this.gutter.classList.toggle("hidden", this.wordWrap);
    }
    const nums = [];
    for (let i = 1; i <= lines; i++) nums.push(String(i));
    this.gutter.textContent = nums.join("\n");
  }

  _updateCursorStatus() {
    const val = this.textarea.value;
    const pos = this.textarea.selectionStart || 0;
    const ln = countLinesUpTo(val, pos);
    const prevNl = val.lastIndexOf("\n", pos - 1);
    const col = pos - (prevNl + 1) + 1;
    const totalLines = countLinesUpTo(val);
    const dirtyLabel = this.dirty ? t("ed_unsaved") : t("ed_saved");
    const bufTag = this.highBufferMode ? t("ed_buf_high") : "";
    const langLabel = this.lang === "plain" ? t("ed_lang_plain") : (LANG_LABEL[this.lang] || t("ed_lang_plain"));
    this.statusLeft.textContent = t("ed_status_left", { ln, col, lines: totalLines, lang: langLabel, buf: bufTag });
    this.statusRight.textContent = t("ed_status_right", { state: dirtyLabel, chars: val.length });
    this.statusRight.classList.toggle("is-dirty", this.dirty);
  }

  _scheduleStatus() {
    if (this.textarea.value.length > ADAPTIVE_DEBOUNCE_BYTES) {
      if (this._statusTimer) clearTimeout(this._statusTimer);
      this._statusTimer = setTimeout(() => {
        this._statusTimer = null;
        this._updateCursorStatus();
      }, 80);
      return;
    }
    this._updateCursorStatus();
  }

  _scheduleFind() {
    if (this.textarea.value.length > ADAPTIVE_DEBOUNCE_BYTES) {
      if (this._findTimer) clearTimeout(this._findTimer);
      this._findTimer = setTimeout(() => {
        this._findTimer = null;
        this._runFind(false);
      }, 120);
      return;
    }
    this._runFind(false);
  }

  _scheduleHighlight() {
    if (!this.highlightEnabled) {
      this.code.textContent = "";
      return;
    }
    if (this.textarea.value.length > 20 * 1024) {
      if (this._hlTimer) clearTimeout(this._hlTimer);
      this._hlTimer = setTimeout(() => {
        this._hlTimer = null;
        this._updateHighlight();
      }, 45);
      return;
    }
    this._updateHighlight();
  }

  _updateAll() {
    this._updateGutter();
    this._scheduleHighlight();
    this._scheduleStatus();
    this._syncScroll();
  }

  _setDirty(flag) {
    if (this.dirty === flag) return;
    this.dirty = flag;
    this.onDirtyChange(flag);
  }

  isDirty() {
    return this.dirty;
  }

  openSearch(focusReplace) {
    this.findBar.classList.remove("hidden");
    const sel = this.textarea.value.slice(this.textarea.selectionStart, this.textarea.selectionEnd);
    if (sel && !sel.includes("\n") && sel.length < 120) {
      this.findInput.value = sel;
    }
    this._runFind(false);
    if (focusReplace) this.replaceInput.focus();
    else this.findInput.focus();
    (focusReplace ? this.replaceInput : this.findInput).select();
  }

  _runFind(jumpToFirst) {
    const needle = this.findInput.value;
    this.matches = [];
    this.matchCursor = -1;
    this.findTruncated = false;
    if (!needle) {
      this.findCount.textContent = "0/0";
      return;
    }
    const flags = this.caseCb.checked ? "g" : "gi";
    const re = new RegExp(escapeRegExp(needle), flags);
    const text = this.textarea.value;
    let m;
    while ((m = re.exec(text)) !== null) {
      this.matches.push({ start: m.index, end: m.index + m[0].length });
      if (this.matches.length >= FIND_MAX_MATCHES) {
        this.findTruncated = true;
        break;
      }
    }
    if (this.matches.length === 0) {
      this.findCount.textContent = "0/0";
      return;
    }
    if (jumpToFirst) {
      this.matchCursor = 0;
      this._selectMatch(0);
    } else {
      this.findCount.textContent = this.findTruncated
        ? `${FIND_MAX_MATCHES}+`
        : t("ed_matches", { n: this.matches.length });
    }
  }

  _stepFind(delta) {
    if (!this.findInput.value) return;
    if (this.matches.length === 0) this._runFind(false);
    if (this.matches.length === 0) return;
    if (this.matchCursor < 0) {
      this.matchCursor = delta > 0 ? 0 : this.matches.length - 1;
    } else {
      this.matchCursor = (this.matchCursor + delta + this.matches.length) % this.matches.length;
    }
    this._selectMatch(this.matchCursor);
  }

  _selectMatch(idx) {
    const hit = this.matches[idx];
    if (!hit) return;
    const suffix = this.findTruncated ? "+" : "";
    this.findCount.textContent = `${idx + 1}/${this.matches.length}${suffix}`;
    this.textarea.focus();
    this.textarea.setSelectionRange(hit.start, hit.end);
    const lineBefore = countLinesUpTo(this.textarea.value, hit.start);
    const lineHeight = 20;
    this.textarea.scrollTop = Math.max(0, (lineBefore - 5) * lineHeight);
    this._syncScroll();
  }

  _replaceCurrent() {
    if (this.textarea.readOnly) return;
    const needle = this.findInput.value;
    if (!needle) return;
    if (this.matches.length === 0) this._runFind(true);
    if (this.matchCursor < 0 && this.matches.length > 0) this.matchCursor = 0;
    const hit = this.matches[this.matchCursor];
    if (!hit) return;
    const rep = this.replaceInput.value;
    const val = this.textarea.value;
    const newPos = hit.start + rep.length;
    this.textarea.value = val.slice(0, hit.start) + rep + val.slice(hit.end);
    this.textarea.setSelectionRange(hit.start, newPos);
    this._setDirty(this.textarea.value !== this.savedContent);
    this._updateAll();
    this._runFind(false);
    if (this.matches.length > 0) {
      const nextIdx = this.matches.findIndex((m) => m.start >= newPos);
      this.matchCursor = nextIdx >= 0 ? nextIdx : 0;
      this._selectMatch(this.matchCursor);
    }
  }

  _replaceAll() {
    if (this.textarea.readOnly) return;
    const needle = this.findInput.value;
    if (!needle) return;
    const flags = this.caseCb.checked ? "g" : "gi";
    const re = new RegExp(escapeRegExp(needle), flags);
    let count = 0;
    this.textarea.value = this.textarea.value.replace(re, () => {
      count += 1;
      return this.replaceInput.value;
    });
    if (count > 0) {
      this._setDirty(this.textarea.value !== this.savedContent);
      this._updateAll();
      this._runFind(false);
      this.onToast(t("ed_replaced_n", { n: count }));
    } else {
      this.onToast(t("ed_no_matches"));
    }
  }

  formatJson() {
    if (this.textarea.readOnly) return;
    try {
      const parsed = JSON.parse(this.textarea.value);
      this.textarea.value = JSON.stringify(parsed, null, 2) + "\n";
      this._setDirty(this.textarea.value !== this.savedContent);
      this._updateAll();
      this.onToast(t("ed_json_ok"));
    } catch (err) {
      this.onToast(t("ed_json_err", { err: err.message }));
    }
  }

  async save() {
    if (this.saving || this.truncated || !this.writable) return;
    this.saving = true;
    this.btnSave.disabled = true;
    this.btnSave.textContent = t("ed_saving");
    try {
      const content = this.textarea.value;
      const res = await this.onSave(content);
      if (res && res.ok) {
        this.savedContent = content;
        this.size = res.size ?? content.length;
        this._setDirty(false);
        this._updateCursorStatus();
        this.onToast(t("ed_file_saved"));
      } else {
        this.onToast((res && res.error) || t("ed_file_save_err"));
      }
    } catch (err) {
      this.onToast(`${t("ed_file_save_err")} ${err.message || err}`);
    } finally {
      this.saving = false;
      this.btnSave.disabled = !this.writable || this.truncated;
      this.btnSave.textContent = t("ed_save");
    }
  }

  async reload() {
    const doReload = async () => {
      const res = await this.onReload();
      if (res && res.ok) {
        this.savedContent = res.content ?? "";
        this.textarea.value = this.savedContent;
        this.size = res.size ?? this.savedContent.length;
        this._setDirty(false);
        this._updateAll();
        this.onToast(t("ed_reloaded"));
      } else if (res && res.error) {
        this.onToast(res.error);
      }
    };
    if (this.dirty) {
      this.confirmDiscard(t("modal_unsaved_reload"), doReload);
      return;
    }
    await doReload();
  }

  refreshLanguage() {
    this.btnSave.textContent = this.saving ? t("ed_saving") : t("ed_save");
    this.btnFind.textContent = t("ed_find");
    this.btnReplace.textContent = t("ed_replace");
    this.btnReload.textContent = t("ed_reload");
    this.btnHighlight.textContent = t("ed_highlight");
    this.btnWrap.textContent = t("ed_wrap");
    if (this.btnFormatJson) this.btnFormatJson.textContent = t("ed_format_json");
    this.findInput.placeholder = t("ed_find_ph");
    this.replaceInput.placeholder = t("ed_replace_ph");
    if (this.btnRep) this.btnRep.textContent = t("ed_replace");
    if (this.btnRepAll) this.btnRepAll.textContent = t("ed_replace_all");
    if (this.binaryWarning) this.noticeEl.textContent = t("ed_warn_binary");
    else if (this.truncated) this.noticeEl.textContent = t("ed_warn_truncated");
    else if (!this.writable) this.noticeEl.textContent = t("ed_readonly");
    this._updateCursorStatus();
  }

  destroy() {
    if (this._hlTimer) {
      clearTimeout(this._hlTimer);
      this._hlTimer = null;
    }
    if (this._statusTimer) {
      clearTimeout(this._statusTimer);
      this._statusTimer = null;
    }
    if (this._findTimer) {
      clearTimeout(this._findTimer);
      this._findTimer = null;
    }
    this.root.removeEventListener("keydown", this._onKeyDown);
  }
}
