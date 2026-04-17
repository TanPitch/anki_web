/* ===========================================================
   STATE & PERSISTENCE
   =========================================================== */
const STORAGE_KEY = "anki_web_state";
let currentDeckId = null;
let studyQueue = [];
let studyIndex = 0;
let currentCard = null;
let answerRevealed = false;
let sessionStats = { again: 0, good: 0, total: 0 };
let sqlReady = false;
const mediaMap = new Map();
const debugLog = [];

let appState = {
    decks: {},
    models: {},
    notes: {},
    cards: {},
    colCrt: null,
};

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    } catch (e) {
        if (e.name === "QuotaExceededError") {
            showToast("Storage full. Progress may not be saved.", "error");
        }
    }
}

function loadState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            appState = { ...appState, ...parsed };
        }
    } catch (e) {
        console.warn("Failed to load state:", e);
    }
}

/* ===========================================================
   HELPERS
   =========================================================== */
function log(msg, type) {
    type = type || "ok";
    debugLog.push({ msg, type, time: new Date().toLocaleTimeString() });
    console.log("[Anki " + type.toUpperCase() + "] " + msg);
    const el = document.getElementById("debug-log");
    if (el) {
        const p = document.createElement("p");
        p.className = "debug-" + type;
        p.textContent = "[" + new Date().toLocaleTimeString() + "] " + msg;
        el.appendChild(p);
        el.scrollTop = el.scrollHeight;
    }
}

function showToast(msg, type) {
    type = type || "info";
    const container = document.getElementById("toast-container");
    const colors = {
        info: "bg-card border-accent/30",
        error: "bg-card border-again/30",
        success: "bg-card border-good/30",
    };
    const icons = {
        info: "fa-circle-info text-accent",
        error: "fa-circle-exclamation text-again",
        success: "fa-circle-check text-good",
    };
    const el = document.createElement("div");
    el.className =
        "toast " +
        (colors[type] || colors.info) +
        " border rounded-lg px-4 py-3 text-sm flex items-center gap-3 shadow-lg";
    el.innerHTML =
        '<i class="fa-solid ' +
        (icons[type] || icons.info) +
        '"></i><span class="flex-1">' +
        msg +
        "</span>";
    container.appendChild(el);
    setTimeout(function () {
        el.classList.add("removing");
        setTimeout(function () {
            el.remove();
        }, 300);
    }, 4000);
}

function showScreen(id) {
    document.querySelectorAll(".screen").forEach(function (s) {
        s.classList.remove("active");
    });
    document.getElementById("screen-" + id).classList.add("active");
}

function escHtml(s) {
    if (s === null || s === undefined) return "";
    var d = document.createElement("div");
    d.textContent = String(s);
    return d.innerHTML;
}

function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/* ===========================================================
   CARD EDITOR LOGIC
   =========================================================== */
let editorMode = "add";
let editorDid = null;
let editorCid = null;
let editorNid = null;

function openAddCard(did) {
    editorMode = "add";
    editorDid = did;
    editorCid = null;
    editorNid = null;

    document.getElementById("editor-title").textContent = "Add Card";
    document.getElementById("editor-model").disabled = false;

    populateModelSelector();

    // If no models exist, create a default "Basic" model
    const mids = Object.keys(appState.models);
    if (mids.length === 0) {
        const newMid = uid();
        appState.models[newMid] = {
            id: newMid,
            name: "Basic",
            type: 0,
            flds: [
                { name: "Front", ord: 0 },
                { name: "Back", ord: 1 },
            ],
            tmpls: [
                { name: "Card 1", ord: 0, qfmt: "{{Front}}", afmt: '{{FrontSide}}<hr id="answer">{{Back}}' },
            ],
            css: ".card {\n  font-family: arial;\n  font-size: 20px;\n  text-align: center;\n  color: #EDE8DF;\n  background-color: #1C1C18;\n}",
        };
        saveState();
        populateModelSelector();
        document.getElementById("editor-model").value = newMid;
    } else {
        document.getElementById("editor-model").value = mids[0];
    }

    updateEditorModel();
    document.getElementById("card-editor-modal").classList.remove("hidden");
}

function openEditCard(cid) {
    editorMode = "edit";
    editorCid = cid;

    const card = appState.cards[cid];
    if (!card) return;

    editorDid = card.did;
    editorNid = card.nid;

    const note = appState.notes[card.nid];
    if (!note) return;

    document.getElementById("editor-title").textContent = "Edit Card";

    populateModelSelector();
    document.getElementById("editor-model").value = note.mid;
    // Lock model selection when editing to prevent field mismatch issues
    document.getElementById("editor-model").disabled = true;

    updateEditorModel(note.fields);
    document.getElementById("card-editor-modal").classList.remove("hidden");
}

function populateModelSelector() {
    const select = document.getElementById("editor-model");
    select.innerHTML = "";
    const mids = Object.keys(appState.models);
    if (mids.length === 0) {
        select.innerHTML = '<option value="">No models available</option>';
        return;
    }
    mids.forEach((mid) => {
        const opt = document.createElement("option");
        opt.value = mid;
        opt.textContent = appState.models[mid].name;
        select.appendChild(opt);
    });
}

function updateEditorModel(existingFields) {
    const mid = document.getElementById("editor-model").value;
    const model = appState.models[mid];
    if (!model) return;

    const fieldsContainer = document.getElementById("editor-fields");
    fieldsContainer.innerHTML = "";

    if (!model.flds || model.flds.length === 0) {
        fieldsContainer.innerHTML = '<p class="text-muted text-sm">This notetype has no fields defined.</p>';
    } else {
        model.flds.forEach((fld, i) => {
            const val = existingFields ? existingFields[i] || "" : "";
            fieldsContainer.innerHTML +=
                "<div>" +
                '<label class="block text-xs text-muted mb-1.5 uppercase tracking-wider font-medium">' +
                escHtml(fld.name) +
                "</label>" +
                '<textarea data-ord="' +
                i +
                '" class="editor-field-input w-full bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-accent resize-y h-24 text-fg/90">' +
                escHtml(val) +
                "</textarea>" +
                "</div>";
        });
    }

    document.getElementById("editor-css").value = model.css || "";
}

function saveEditorCard() {
    const mid = document.getElementById("editor-model").value;
    const model = appState.models[mid];
    if (!model) {
        showToast("Invalid notetype selected", "error");
        return;
    }

    // Collect fields
    const fieldInputs = document.querySelectorAll(".editor-field-input");
    const fields = [];
    fieldInputs.forEach((input) => {
        fields.push(input.value);
    });

    // Update Model CSS
    const css = document.getElementById("editor-css").value;
    appState.models[mid].css = css;

    if (editorMode === "add") {
        const nid = uid();
        const now = Math.floor(Date.now() / 1000);

        appState.notes[nid] = {
            id: nid,
            mid: mid,
            fields: fields,
            tags: [],
        };

        // Create a card for each template in the model
        model.tmpls.forEach((tmpl, ord) => {
            const cid = uid();
            appState.cards[cid] = {
                id: cid,
                nid: nid,
                did: editorDid,
                ord: ord,
                type: 0,
                queue: 0,
                due: Date.now(),
                ivl: 0,
                factor: 2500,
                reps: 0,
                lapses: 0,
                left: 0,
                mod: now,
            };
        });

        showToast("Card added successfully", "success");
    } else {
        // Edit mode
        const note = appState.notes[editorNid];
        if (note) {
            note.fields = fields;
            // note.mid = mid; // Mid is locked during edit
        }
        showToast("Card updated", "success");
    }

    saveState();
    closeEditorModal();

    // Refresh the Deck UI
    if (document.getElementById("screen-deck").classList.contains("active")) {
        openDeck(editorDid);
        // If browser is open, refresh it
        if (!document.getElementById("browser-section").classList.contains("hidden")) {
            browseDeck(editorDid);
        }
    }
}

function closeEditorModal() {
    document.getElementById("card-editor-modal").classList.add("hidden");
}

/* ===========================================================
   BACKGROUND PARTICLES
   =========================================================== */
function initParticles() {
    var container = document.getElementById("bg-particles");
    for (var i = 0; i < 10; i++) {
        var p = document.createElement("div");
        p.className = "bg-particle";
        var size = 120 + Math.random() * 180;
        p.style.cssText =
            "width:" +
            size +
            "px;height:" +
            size +
            "px;left:" +
            Math.random() * 100 +
            "%;animation-duration:" +
            (18 + Math.random() * 20) +
            "s;animation-delay:" +
            Math.random() * 15 +
            "s;";
        container.appendChild(p);
    }
}

/* ===========================================================
   LOADING OVERLAY
   =========================================================== */
function showLoading(msg) {
    document.getElementById("loading-text").textContent = msg || "Loading...";
    document.getElementById("loading-overlay").classList.remove("hidden");
}
function hideLoading() {
    document.getElementById("loading-overlay").classList.add("hidden");
}

/* ===========================================================
   APKG IMPORT — ROBUST, MULTI-FORMAT
   =========================================================== */
async function handleFileImport(event) {
    var file = event.target.files[0];
    if (!file) return;
    event.target.value = "";
    showLoading("Reading archive...");
    try {
        await importApkg(file);
    } catch (e) {
        console.error("Import error:", e);
        log("Import failed: " + e.message, "err");
        showToast("Failed to import: " + e.message, "error");
    }
    hideLoading();
}

async function importApkg(file) {
    debugLog.length = 0;
    var logEl = document.getElementById("debug-log");
    if (logEl) logEl.innerHTML = "";

    showLoading("Extracting archive...");
    log("Opening file: " + file.name + " (" + (file.size / 1024 / 1024).toFixed(2) + " MB)");
    var zip = await JSZip.loadAsync(file);

    var dbFile = null;
    var possibleNames = ["collection.anki21b", "collection.anki21", "collection.anki2"];
    for (var i = 0; i < possibleNames.length; i++) {
        dbFile = zip.file(possibleNames[i]);
        if (dbFile) {
            log("Found database: " + possibleNames[i]);
            break;
        }
    }
    if (!dbFile) {
        var allFiles = Object.keys(zip.files);
        var collectionFiles = allFiles.filter(function (n) {
            return n.startsWith("collection");
        });
        if (collectionFiles.length > 0) {
            dbFile = zip.file(collectionFiles[0]);
            log("Found database (fallback): " + collectionFiles[0]);
        }
    }
    if (!dbFile) {
        log("No collection database found in archive", "err");
        throw new Error("No collection database found. Is this a valid .apkg file?");
    }

    showLoading("Loading database...");
    var dbData = await dbFile.async("arraybuffer");
    log("Database size: " + (dbData.byteLength / 1024).toFixed(1) + " KB");

    if (!sqlReady) {
        try {
            var SQL = await initSqlJs({
                locateFile: function (f) {
                    return "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/" + f;
                },
            });
            window._SQL = SQL;
            sqlReady = true;
            log("sql.js initialized");
        } catch (e) {
            log("sql.js init failed: " + e.message, "err");
            throw new Error("Failed to initialize database engine");
        }
    }
    var db = new window._SQL.Database(new Uint8Array(dbData));
    log("Database opened");

    function safeQuery(sql) {
        try {
            var result = db.exec(sql);
            if (!result.length || !result[0].values.length) return [];
            var cols = result[0].columns;
            return result[0].values.map(function (row) {
                var obj = {};
                cols.forEach(function (c, idx) {
                    obj[c] = row[idx];
                });
                return obj;
            });
        } catch (e) {
            log("SQL failed: " + sql + " — " + e.message, "warn");
            return [];
        }
    }

    function safeJsonParse(val) {
        if (val === null || val === undefined) return null;
        var str = String(val);
        if (!str || str === "null" || str === "{}") return null;
        try {
            return JSON.parse(str);
        } catch (e) {
            return null;
        }
    }

    showLoading("Detecting schema...");
    var tables = safeQuery("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    var tableNames = new Set(
        tables.map(function (t) {
            return t.name;
        }),
    );
    log("Tables: " + [...tableNames].join(", "));

    var colCrt = Math.floor(Date.now() / 1000);
    var modelsJson = null;
    var decksJson = null;

    if (tableNames.has("col")) {
        showLoading("Parsing collection (legacy)...");
        var colRows = safeQuery("SELECT * FROM col LIMIT 1");
        if (colRows.length > 0) {
            var col = colRows[0];
            log("col columns: " + Object.keys(col).join(", "));
            if (col.crt != null) colCrt = Number(col.crt);
            if (col.models != null && col.models !== "") {
                modelsJson = safeJsonParse(col.models);
                log(
                    "Legacy models: " +
                        (modelsJson ? Object.keys(modelsJson).length + " found" : "parse failed"),
                    modelsJson ? "ok" : "warn",
                );
            } else {
                log("No models column in col table", "warn");
            }
            if (col.decks != null && col.decks !== "") {
                decksJson = safeJsonParse(col.decks);
                log(
                    "Legacy decks: " +
                        (decksJson ? Object.keys(decksJson).length + " found" : "parse failed"),
                    decksJson ? "ok" : "warn",
                );
            } else {
                log("No decks column in col table", "warn");
            }
        } else {
            log("col table is empty", "warn");
        }
    } else {
        log("No col table found", "warn");
    }

    if (!decksJson && tableNames.has("decks")) {
        showLoading("Parsing decks (new format)...");
        var deckRows = safeQuery("SELECT * FROM decks");
        decksJson = {};
        for (var di = 0; di < deckRows.length; di++) {
            var dr = deckRows[di];
            var did = String(dr.id);
            var common = safeJsonParse(dr.common) || {};
            decksJson[did] = {
                name: dr.name || common.name || "Deck " + did,
                desc: common.desc || "",
                mod: dr.mtime_secs || common.mod || 0,
                newToday: common.newToday || [0, 0],
                revToday: common.revToday || [0, 0],
                lrnToday: common.lrnToday || [0, 0],
                dyn: common.dyn || 0,
            };
        }
        log("New-format decks: " + deckRows.length + " found");
    }

    if (!modelsJson && tableNames.has("notetypes")) {
        showLoading("Parsing notetypes (new format)...");
        var ntRows = safeQuery("SELECT * FROM notetypes");
        modelsJson = {};
        for (var ni = 0; ni < ntRows.length; ni++) {
            var nr = ntRows[ni];
            var mid = String(nr.id);
            var config = safeJsonParse(nr.config) || {};
            modelsJson[mid] = {
                name: nr.name || config.name || "NoteType " + mid,
                type: config.type || 0,
                flds: config.flds || [],
                tmpls: config.tmpls || [],
                css: config.css || "",
            };
        }
        log("New-format notetypes: " + ntRows.length + " found");
    }

    appState.colCrt = colCrt;

    if (modelsJson && typeof modelsJson === "object") {
        var modelCount = 0;
        for (var mk in modelsJson) {
            if (!modelsJson.hasOwnProperty(mk)) continue;
            var m = modelsJson[mk];
            if (!m || typeof m !== "object") continue;
            appState.models[mk] = {
                id: mk,
                name: m.name || "Unnamed",
                type: m.type || 0,
                flds: Array.isArray(m.flds)
                    ? m.flds.map(function (f) {
                          return { name: f && f.name ? f.name : "", ord: f && f.ord != null ? f.ord : 0 };
                      })
                    : [],
                tmpls: Array.isArray(m.tmpls)
                    ? m.tmpls.map(function (t) {
                          return {
                              name: t && t.name ? t.name : "",
                              ord: t && t.ord != null ? t.ord : 0,
                              qfmt: t && t.qfmt ? t.qfmt : "",
                              afmt: t && t.afmt ? t.afmt : "",
                          };
                      })
                    : [],
                css: m.css || "",
            };
            modelCount++;
        }
        log("Stored " + modelCount + " models");
    } else {
        log("No model data found", "warn");
    }

    if (decksJson && typeof decksJson === "object") {
        var deckCount = 0;
        for (var dk in decksJson) {
            if (!decksJson.hasOwnProperty(dk)) continue;
            var d = decksJson[dk];
            if (!d || typeof d !== "object") continue;
            var deckName = d.name || "Deck " + dk;
            if (appState.decks[dk]) {
                appState.decks[dk].name = deckName;
                appState.decks[dk].desc = d.desc || "";
            } else {
                appState.decks[dk] = {
                    id: dk,
                    name: deckName,
                    desc: d.desc || "",
                    mod: d.mod || 0,
                    newToday: d.newToday || [0, 0],
                    revToday: d.revToday || [0, 0],
                    lrnToday: d.lrnToday || [0, 0],
                };
            }
            deckCount++;
        }
        log("Stored " + deckCount + " decks");
    } else {
        log("No deck data found", "err");
    }

    showLoading("Loading notes...");
    var noteRows = safeQuery("SELECT * FROM notes");
    var notesImported = 0;
    for (var ri = 0; ri < noteRows.length; ri++) {
        var row = noteRows[ri];
        var nid = String(row.id);
        if (appState.notes[nid]) continue;
        var fields = row.flds != null ? String(row.flds).split("\x1f") : [""];
        appState.notes[nid] = {
            id: nid,
            mid: String(row.mid || ""),
            fields: fields,
            tags: row.tags && String(row.tags).trim() ? String(row.tags).trim().split(/\s+/) : [],
        };
        notesImported++;
    }
    log("Imported " + notesImported + " notes (total in DB: " + noteRows.length + ")");

    showLoading("Loading cards...");
    var cardRows = safeQuery("SELECT * FROM cards");
    var cardsImported = 0;
    for (var ci = 0; ci < cardRows.length; ci++) {
        var cr = cardRows[ci];
        var cid = String(cr.id);
        if (appState.cards[cid]) continue;
        var type = cr.type != null ? Number(cr.type) : 0;
        var queue = cr.queue != null ? Number(cr.queue) : 0;
        var due = cr.due != null ? Number(cr.due) : 0;
        if (type === 0 && (queue === 0 || queue === -3)) {
            due = Date.now();
        } else if (type === 1 || type === 3 || queue === 1 || queue === 3) {
            due = due * 1000;
        } else if (type === 2 && queue === 2) {
            due = (colCrt + due) * 86400 * 1000;
        } else if (queue === -1) {
            due = (colCrt + due) * 86400 * 1000;
        } else {
            due = Date.now();
        }
        appState.cards[cid] = {
            id: cid,
            nid: String(cr.nid || ""),
            did: String(cr.did || ""),
            ord: cr.ord != null ? Number(cr.ord) : 0,
            type: type,
            queue: queue,
            due: due,
            ivl: cr.ivl != null ? Number(cr.ivl) : 0,
            factor: cr.factor != null ? Number(cr.factor) : 2500,
            reps: cr.reps != null ? Number(cr.reps) : 0,
            lapses: cr.lapses != null ? Number(cr.lapses) : 0,
            left: cr.left != null ? Number(cr.left) : 0,
            mod: cr.mod != null ? Number(cr.mod) : 0,
        };
        cardsImported++;
    }
    log("Imported " + cardsImported + " cards (total in DB: " + cardRows.length + ")");

    var cardDeckIds = new Set();
    var allCards = Object.values(appState.cards);
    for (var ai = 0; ai < allCards.length; ai++) {
        cardDeckIds.add(allCards[ai].did);
    }
    var fallbackCount = 0;
    cardDeckIds.forEach(function (did) {
        if (!appState.decks[did]) {
            appState.decks[did] = {
                id: did,
                name: "Deck " + did,
                desc: "",
                mod: 0,
                newToday: [0, 0],
                revToday: [0, 0],
                lrnToday: [0, 0],
            };
            fallbackCount++;
            log("Created fallback deck for missing ID " + did, "warn");
        }
    });
    if (fallbackCount > 0) log(fallbackCount + " cards referenced non-existent decks", "warn");

    showLoading("Extracting media...");
    var mediaFile = zip.file("media");
    if (mediaFile) {
        try {
            var mediaStr = await mediaFile.async("string");
            var mediaJson = safeJsonParse(mediaStr);
            if (mediaJson && typeof mediaJson === "object") {
                var entries = Object.entries(mediaJson);
                var mediaCount = 0;
                for (var ei = 0; ei < entries.length; ei++) {
                    var num = entries[ei][0];
                    var filename = entries[ei][1];
                    try {
                        var mf = zip.file(num);
                        if (mf) {
                            var blob = await mf.async("blob");
                            mediaMap.set(filename, URL.createObjectURL(blob));
                            mediaCount++;
                        }
                    } catch (e) {}
                    if (ei > 0 && ei % 100 === 0)
                        showLoading("Extracting media (" + ei + "/" + entries.length + ")...");
                }
                log("Extracted " + mediaCount + "/" + entries.length + " media files");
            }
        } catch (e) {
            log("Media extraction issue: " + e.message, "warn");
        }
    }

    db.close();
    saveState();

    var finalDeckCount = Object.keys(appState.decks).length;
    var finalCardCount = Object.keys(appState.cards).length;
    log("--- IMPORT COMPLETE ---");
    log(
        "Decks: " +
            finalDeckCount +
            ", Notes: " +
            Object.keys(appState.notes).length +
            ", Cards: " +
            finalCardCount,
    );

    if (finalDeckCount === 0 && finalCardCount === 0) {
        showToast(
            "This APKG appears empty or uses an unsupported format. Press Ctrl+D for details.",
            "error",
        );
    } else {
        showToast("Imported " + cardsImported + " cards across " + finalDeckCount + " deck(s)", "success");
    }
    renderHome();
}

/* ===========================================================
   TEMPLATE RENDERING
   =========================================================== */
function renderTemplate(template, fieldMap, cardOrd, modelType, isAnswer) {
    if (!template) return "";
    var result = template;
    result = result.replace(/\{\{cloze:(\w+)\}\}/gi, function (match, fname) {
        var val = fieldMap[fname] || "";
        return renderCloze(val, cardOrd, isAnswer);
    });
    result = result.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, function (match, fname, content) {
        var val = fieldMap[fname];
        return val && String(val).trim() ? content : "";
    });
    result = result.replace(/\{\{\^(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, function (match, fname, content) {
        var val = fieldMap[fname];
        return !val || !String(val).trim() ? content : "";
    });
    result = result.replace(/\{\{type:(\w+)\}\}/gi, function (match, fname) {
        if (isAnswer) {
            return (
                '<div style="border-bottom:2px solid #D4A017;padding:2px 0;font-weight:600;">' +
                (fieldMap[fname] || "") +
                "</div>"
            );
        }
        return '<div style="border-bottom:1px solid #2A2A24;padding:4px 0;color:#7D7B72;font-style:italic;">Type answer...</div>';
    });
    result = result.replace(/\{\{(\w+)\}\}/g, function (match, fname) {
        if (fname === "FrontSide") return fieldMap["FrontSide"] || "";
        return fieldMap[fname] !== undefined ? fieldMap[fname] : match;
    });
    return result;
}

function renderCloze(text, ordinal, isAnswer) {
    if (!text) return "";
    return text.replace(/\{\{c(\d+)::(.*?)(?:::(.*?))?\}\}/g, function (match, cNum, cText, cHint) {
        var n = parseInt(cNum, 10);
        if (n === ordinal + 1) {
            if (isAnswer) return '<span class="cloze-reveal">' + cText + "</span>";
            return '<span class="cloze-blank">[' + (cHint || "...") + "]</span>";
        }
        return '<span class="cloze-passive">' + cText + "</span>";
    });
}

function replaceMediaRefs(html) {
    html = html.replace(
        /<img\s+([^>]*?)src=["']([^"']+)["']([^>]*?)>/gi,
        function (match, before, src, after) {
            var blobUrl = mediaMap.get(src);
            if (blobUrl) return "<img " + before + 'src="' + blobUrl + '"' + after + ">";
            return match;
        },
    );
    html = html.replace(/\[sound:([^\]]+)\]/g, function (match, filename) {
        var blobUrl = mediaMap.get(filename);
        if (blobUrl)
            return '<audio controls src="' + blobUrl + '" style="width:100%;margin:8px 0;"></audio>';
        return '<span style="color:#7D7B72;font-size:12px;">[audio: ' + filename + "]</span>";
    });
    return html;
}

/* ===========================================================
   CARD RENDERING
   =========================================================== */
function renderCardFace(card, face) {
    var note = appState.notes[card.nid];
    if (!note) return '<p style="color:#7D7B72;">Note not found (nid: ' + card.nid + ")</p>";
    var model = appState.models[note.mid];
    if (!model) return '<p style="color:#7D7B72;">Model not found (mid: ' + note.mid + ")</p>";
    var fieldMap = {};
    if (model.flds && note.fields) {
        for (var fi = 0; fi < model.flds.length; fi++) {
            var fname = model.flds[fi].name;
            fieldMap[fname] = fi < note.fields.length ? note.fields[fi] : "";
        }
    }
    var tmpl = null;
    if (model.tmpls && model.tmpls.length > 0) {
        tmpl = model.tmpls[card.ord] || model.tmpls[0];
    }
    if (!tmpl) return '<p style="color:#7D7B72;">Template not found</p>';
    var html;
    var isAnswer = face === "back";
    if (face === "front") {
        html = renderTemplate(tmpl.qfmt, fieldMap, card.ord, model.type, false);
    } else {
        var frontHtml = renderTemplate(tmpl.qfmt, fieldMap, card.ord, model.type, false);
        fieldMap["FrontSide"] = frontHtml;
        html = renderTemplate(tmpl.afmt, fieldMap, card.ord, model.type, true);
    }
    html = replaceMediaRefs(html);
    return html;
}

function getCardCSS(card) {
    var note = appState.notes[card.nid];
    if (!note) return "";
    var model = appState.models[note.mid];
    return model ? model.css || "" : "";
}

/* ===========================================================
   SM-2 SCHEDULING
   =========================================================== */
function scheduleCard(card, rating) {
    var now = Date.now();
    card.reps = (card.reps || 0) + 1;
    card.mod = Math.floor(now / 1000);
    if (rating === 1) {
        card.lapses = (card.lapses || 0) + 1;
        card.type = 1;
        card.queue = 1;
        card.ivl = 0;
        card.due = now + 60000;
        card.left = 1001;
        card.factor = Math.max(1300, (card.factor || 2500) - 200);
    } else if (rating === 2) {
        if (card.type === 0) {
            card.type = 1;
            card.queue = 1;
            card.ivl = 0;
            card.due = now + 600000;
            card.left = 1;
        } else if (card.type === 1 || card.type === 3) {
            card.due = now + 600000;
            card.left = 1;
        } else {
            card.ivl = Math.max(1, Math.ceil(card.ivl * 1.2));
            card.due = now + card.ivl * 86400000;
            card.factor = Math.max(1300, (card.factor || 2500) - 150);
        }
    } else if (rating === 3) {
        if (card.type === 0) {
            card.type = 2;
            card.queue = 2;
            card.ivl = 1;
            card.due = now + 86400000;
            card.factor = card.factor || 2500;
        } else if (card.type === 1 || card.type === 3) {
            card.type = 2;
            card.queue = 2;
            card.ivl = Math.max(1, card.ivl || 1);
            card.due = now + card.ivl * 86400000;
            card.factor = card.factor || 2500;
        } else {
            var ease = (card.factor || 2500) / 1000;
            card.ivl = Math.max(card.ivl + 1, Math.ceil(card.ivl * ease));
            card.due = now + card.ivl * 86400000;
        }
    } else if (rating === 4) {
        if (card.type === 0) {
            card.type = 2;
            card.queue = 2;
            card.ivl = 4;
            card.due = now + 4 * 86400000;
            card.factor = Math.min(2500, (card.factor || 2500) + 150);
        } else if (card.type === 1 || card.type === 3) {
            card.type = 2;
            card.queue = 2;
            card.ivl = Math.max(4, Math.ceil((card.ivl || 1) * 1.3));
            card.due = now + card.ivl * 86400000;
            card.factor = Math.min(2500, (card.factor || 2500) + 150);
        } else {
            var ease2 = (card.factor || 2500) / 1000;
            card.ivl = Math.max(card.ivl + 1, Math.ceil(card.ivl * ease2 * 1.3));
            card.due = now + card.ivl * 86400000;
            card.factor = Math.min(2500, (card.factor || 2500) + 150);
        }
    }
    appState.cards[card.id] = card;
    saveState();
}

function calcNextInterval(card, rating) {
    var c = Object.assign({}, card);
    var now = Date.now();
    var ivl = 0;
    if (rating === 1) {
        ivl = 60000;
    } else if (rating === 2) {
        if (c.type === 0) ivl = 600000;
        else if (c.type === 1 || c.type === 3) ivl = 600000;
        else ivl = Math.max(1, Math.ceil(c.ivl * 1.2)) * 86400000;
    } else if (rating === 3) {
        if (c.type === 0) ivl = 86400000;
        else if (c.type === 1 || c.type === 3) ivl = Math.max(1, c.ivl || 1) * 86400000;
        else {
            var e = (c.factor || 2500) / 1000;
            ivl = Math.max(c.ivl + 1, Math.ceil(c.ivl * e)) * 86400000;
        }
    } else if (rating === 4) {
        if (c.type === 0) ivl = 4 * 86400000;
        else if (c.type === 1 || c.type === 3) ivl = Math.max(4, Math.ceil((c.ivl || 1) * 1.3)) * 86400000;
        else {
            var e2 = (c.factor || 2500) / 1000;
            ivl = Math.max(c.ivl + 1, Math.ceil(c.ivl * e2 * 1.3)) * 86400000;
        }
    }
    return ivl;
}

function formatInterval(ms) {
    if (ms < 60000) return "<1m";
    if (ms < 3600000) return Math.round(ms / 60000) + "m";
    if (ms < 86400000) return Math.round(ms / 3600000) + "h";
    var days = Math.round(ms / 86400000);
    if (days < 30) return days + "d";
    if (days < 365) return Math.round(days / 30) + "mo";
    return Math.round(days / 365) + "y";
}

/* ===========================================================
   STUDY QUEUE & COUNTS
   =========================================================== */
function buildStudyQueue(deckId) {
    var now = Date.now();
    var deckCards = Object.values(appState.cards).filter(function (c) {
        return c.did === deckId && c.queue >= 0;
    });
    var learning = deckCards.filter(function (c) {
        return (c.type === 1 || c.type === 3) && c.due <= now;
    });
    var review = deckCards.filter(function (c) {
        return c.type === 2 && c.due <= now;
    });
    var newCards = deckCards.filter(function (c) {
        return c.type === 0;
    });
    learning.sort(function (a, b) {
        return a.due - b.due;
    });
    review.sort(function (a, b) {
        return a.due - b.due;
    });
    newCards.sort(function (a, b) {
        return a.due - b.due;
    });
    var deck = appState.decks[deckId];
    var newTodayCount = deck && deck.newToday ? deck.newToday[1] : 0;
    var newRemaining = Math.max(0, 20 - newTodayCount);
    return learning.concat(review).concat(newCards.slice(0, newRemaining));
}

function getDeckCounts(deckId) {
    var now = Date.now();
    var deckCards = Object.values(appState.cards).filter(function (c) {
        return c.did === deckId;
    });
    return {
        new: deckCards.filter(function (c) {
            return c.type === 0 && c.queue >= 0;
        }).length,
        learning: deckCards.filter(function (c) {
            return (c.type === 1 || c.type === 3) && c.queue >= 0;
        }).length,
        review: deckCards.filter(function (c) {
            return c.type === 2 && c.queue >= 0 && c.due <= now;
        }).length,
        total: deckCards.filter(function (c) {
            return c.queue >= 0;
        }).length,
    };
}

/* ===========================================================
   HOME SCREEN
   =========================================================== */
function renderHome() {
    var deckList = document.getElementById("deck-list");
    var emptyState = document.getElementById("empty-state");
    var todaySummary = document.getElementById("today-summary");
    var decksWithCards = new Set();
    var allCards = Object.values(appState.cards);
    for (var i = 0; i < allCards.length; i++) {
        decksWithCards.add(allCards[i].did);
    }
    var deckIds = Object.keys(appState.decks).filter(function (did) {
        return decksWithCards.has(did);
    });

    if (deckIds.length === 0) {
        deckList.innerHTML = "";
        emptyState.classList.remove("hidden");
        todaySummary.classList.add("hidden");
        return;
    }
    emptyState.classList.add("hidden");
    todaySummary.classList.remove("hidden");

    var totalDue = 0,
        totalNew = 0;
    var html = "";
    for (var di = 0; di < deckIds.length; di++) {
        var did = deckIds[di];
        var deck = appState.decks[did];
        var counts = getDeckCounts(did);
        var due = counts.review + counts.learning;
        totalDue += due;
        totalNew += counts.new;
        var progress = counts.total > 0 ? ((counts.total - counts.new) / counts.total) * 100 : 0;
        var hasDue = due > 0 || counts.new > 0;
        html +=
            '<div class="deck-card bg-card border border-border rounded-xl p-5 cursor-pointer hover:border-accent/30 transition-all" onclick="openDeck(\'' +
            did +
            "')\">" +
            '<div class="flex items-center justify-between mb-3">' +
            '<h3 class="font-semibold text-sm truncate flex-1 mr-3">' +
            escHtml(deck.name) +
            "</h3>" +
            (hasDue
                ? '<span class="px-2 py-0.5 bg-accent/15 text-accent text-[10px] font-semibold rounded-full whitespace-nowrap">Study</span>'
                : "") +
            "</div>" +
            '<div class="h-1 bg-border rounded-full overflow-hidden mb-3">' +
            '<div class="h-full bg-accent/50 rounded-full progress-fill" style="width:' +
            progress +
            '%"></div>' +
            "</div>" +
            '<div class="flex items-center gap-4 text-xs text-muted">' +
            '<span class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-accent"></span>' +
            counts.new +
            " new</span>" +
            '<span class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-hard"></span>' +
            counts.learning +
            " learn</span>" +
            '<span class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-good"></span>' +
            counts.review +
            " review</span>" +
            "</div></div>";
    }
    deckList.innerHTML = html;
    document.getElementById("today-due").textContent = totalDue;
    document.getElementById("today-new").textContent = totalNew;
}

/* ===========================================================
   DECK SCREEN
   =========================================================== */
function openDeck(did) {
    currentDeckId = did;
    var deck = appState.decks[did];
    if (!deck) {
        showToast("Deck not found", "error");
        showScreen("home");
        return;
    }
    var counts = getDeckCounts(did);
    document.getElementById("deck-title").textContent = deck.name;
    document.getElementById("stat-new").textContent = counts.new;
    document.getElementById("stat-learning").textContent = counts.learning;
    document.getElementById("stat-review").textContent = counts.review;
    var btnStudy = document.getElementById("btn-study");
    var due = counts.review + counts.learning + Math.min(counts.new, 20);
    if (due > 0) {
        btnStudy.innerHTML = '<i class="fa-solid fa-play text-xs"></i> Study Now (' + due + ")";
        btnStudy.disabled = false;
        btnStudy.classList.remove("opacity-50");
    } else {
        btnStudy.innerHTML = '<i class="fa-solid fa-check text-xs"></i> All Done For Today';
        btnStudy.disabled = true;
        btnStudy.classList.add("opacity-50");
    }
    document.getElementById("browser-section").classList.add("hidden");
    showScreen("deck");
}

function browseDeck(did) {
    var section = document.getElementById("browser-section");
    var list = document.getElementById("browser-list");
    section.classList.toggle("hidden");
    if (section.classList.contains("hidden")) return;
    var deckCards = Object.values(appState.cards).filter(function (c) {
        return c.did === did;
    });
    var typeLabels = { 0: "New", 1: "Learn", 2: "Review", 3: "Relearn" };
    var typeColors = { 0: "text-accent", 1: "text-hard", 2: "text-good", 3: "text-hard" };
    var html = "";
    var shown = 0;
    for (var i = 0; i < deckCards.length && shown < 100; i++) {
        var card = deckCards[i];
        var note = appState.notes[card.nid];
        if (!note) continue;
        var preview = "(empty)";
        if (note.fields && note.fields.length > 0 && note.fields[0]) {
            preview = note.fields[0].replace(/<[^>]+>/g, "").substring(0, 80);
        }
        var typeLabel = typeLabels[card.type] || "?";
        var typeColor = typeColors[card.type] || "text-muted";
        html +=
            '<div class="bg-card/50 border border-border rounded-lg px-4 py-3 flex items-center gap-3">' +
            '<span class="text-[10px] font-medium ' +
            typeColor +
            ' whitespace-nowrap">' +
            typeLabel +
            "</span>" +
            '<span class="text-sm truncate flex-1">' +
            escHtml(preview) +
            "</span>" +
            '<span class="text-[10px] text-muted font-mono mr-2">' +
            card.ivl +
            "d</span>" +
            "<button onclick=\"openEditCard('" +
            card.id +
            '\')" class="w-7 h-7 rounded flex items-center justify-center hover:bg-accent/20 text-muted hover:text-accent transition-colors" title="Edit"><i class="fa-solid fa-pen text-[10px]"></i></button>' +
            "</div>";
        shown++;
    }
    if (deckCards.length > 100)
        html +=
            '<p class="text-xs text-muted text-center py-2">Showing first 100 of ' +
            deckCards.length +
            " cards</p>";
    list.innerHTML = html || '<p class="text-muted text-sm text-center py-4">No cards found</p>';
}

function resetDeckProgress(did) {
    var deckCards = Object.values(appState.cards).filter(function (c) {
        return c.did === did;
    });
    for (var i = 0; i < deckCards.length; i++) {
        var card = deckCards[i];
        card.type = 0;
        card.queue = 0;
        card.ivl = 0;
        card.factor = 2500;
        card.reps = 0;
        card.lapses = 0;
        card.left = 0;
        card.due = Date.now();
        card.mod = Math.floor(Date.now() / 1000);
        appState.cards[card.id] = card;
    }
    var deck = appState.decks[did];
    if (deck) {
        deck.newToday = [0, 0];
        deck.revToday = [0, 0];
        deck.lrnToday = [0, 0];
    }
    saveState();
    showToast("Progress reset", "info");
    openDeck(did);
}

function confirmDeleteDeck() {
    var btn = document.querySelector('#screen-deck header button[aria-label="Delete deck"]');
    if (!btn) return;
    if (btn.dataset.confirming === "true") {
        deleteDeck(currentDeckId);
        return;
    }
    btn.dataset.confirming = "true";
    btn.innerHTML = '<i class="fa-solid fa-trash text-xs text-again"></i>';
    btn.classList.add("!bg-again/20");
    setTimeout(function () {
        btn.dataset.confirming = "false";
        btn.innerHTML = '<i class="fa-solid fa-trash text-xs text-muted"></i>';
        btn.classList.remove("!bg-again/20");
    }, 2000);
}

function deleteDeck(did) {
    var cardIds = Object.keys(appState.cards).filter(function (cid) {
        return appState.cards[cid].did === did;
    });
    var noteIds = new Set(
        cardIds.map(function (cid) {
            return appState.cards[cid].nid;
        }),
    );
    cardIds.forEach(function (cid) {
        delete appState.cards[cid];
    });
    noteIds.forEach(function (nid) {
        if (
            Object.values(appState.cards).filter(function (c) {
                return c.nid === nid;
            }).length === 0
        )
            delete appState.notes[nid];
    });
    delete appState.decks[did];
    saveState();
    showToast("Deck deleted", "info");
    renderHome();
    showScreen("home");
}

/* ===========================================================
   STUDY SCREEN
   =========================================================== */
function startStudy(did) {
    currentDeckId = did;
    studyQueue = buildStudyQueue(did);
    studyIndex = 0;
    sessionStats = { again: 0, good: 0, total: 0 };
    if (studyQueue.length === 0) {
        showToast("No cards due right now", "info");
        return;
    }
    var deck = appState.decks[did];
    if (deck) {
        var today = Math.floor(Date.now() / 86400000);
        if (!deck.newToday || deck.newToday[0] !== today) deck.newToday = [today, 0];
        if (!deck.revToday || deck.revToday[0] !== today) deck.revToday = [today, 0];
        if (!deck.lrnToday || deck.lrnToday[0] !== today) deck.lrnToday = [today, 0];
    }
    answerRevealed = false;
    showScreen("study");
    showCurrentCard();
}

function showCurrentCard() {
    if (studyIndex >= studyQueue.length) {
        finishStudy();
        return;
    }
    currentCard = studyQueue[studyIndex];
    answerRevealed = false;
    var typeLabels = { 0: "New", 1: "Learning", 2: "Review", 3: "Relearn" };
    document.getElementById("study-type-badge").textContent = typeLabels[currentCard.type] || "Card";
    document.getElementById("study-counter").textContent = studyIndex + 1 + " / " + studyQueue.length;
    document.getElementById("study-progress").style.width = (studyIndex / studyQueue.length) * 100 + "%";
    var cardEl = document.getElementById("card-display");
    var contentEl = document.getElementById("card-content");
    cardEl.classList.add("card-slide-in");
    setTimeout(function () {
        cardEl.classList.remove("card-slide-in");
    }, 300);
    var frontHtml = renderCardFace(currentCard, "front");
    var css = getCardCSS(currentCard);
    contentEl.innerHTML = "<style>" + css + '</style><div class="card">' + frontHtml + "</div>";
    document.getElementById("show-answer-container").classList.remove("hidden");
    document.getElementById("rating-container").classList.add("hidden");
}

function revealAnswer() {
    if (answerRevealed || !currentCard) return;
    answerRevealed = true;
    var cardEl = document.getElementById("card-display");
    cardEl.classList.add("card-flip-out");
    setTimeout(function () {
        var backHtml = renderCardFace(currentCard, "back");
        var css = getCardCSS(currentCard);
        document.getElementById("card-content").innerHTML =
            "<style>" + css + '</style><div class="card">' + backHtml + "</div>";
        cardEl.classList.remove("card-flip-out");
        cardEl.classList.add("card-flip-in");
        setTimeout(function () {
            cardEl.classList.remove("card-flip-in");
        }, 300);
        document.getElementById("ivl-again").textContent = formatInterval(calcNextInterval(currentCard, 1));
        document.getElementById("ivl-hard").textContent = formatInterval(calcNextInterval(currentCard, 2));
        document.getElementById("ivl-good").textContent = formatInterval(calcNextInterval(currentCard, 3));
        document.getElementById("ivl-easy").textContent = formatInterval(calcNextInterval(currentCard, 4));
        document.getElementById("show-answer-container").classList.add("hidden");
        document.getElementById("rating-container").classList.remove("hidden");
    }, 280);
}

function rateCard(rating) {
    if (!currentCard || !answerRevealed) return;
    sessionStats.total++;
    if (rating === 1) sessionStats.again++;
    else sessionStats.good++;
    var deck = appState.decks[currentDeckId];
    if (deck) {
        if (currentCard.type === 0) deck.newToday[1]++;
        else if (currentCard.type === 2) deck.revToday[1]++;
        else deck.lrnToday[1]++;
    }
    scheduleCard(currentCard, rating);
    if (rating === 1) studyQueue.push(currentCard);
    var cardEl = document.getElementById("card-display");
    cardEl.classList.add("card-slide-out");
    setTimeout(function () {
        cardEl.classList.remove("card-slide-out");
        studyIndex++;
        showCurrentCard();
    }, 220);
}

function finishStudy() {
    document.getElementById("complete-deck-name").textContent = appState.decks[currentDeckId]
        ? appState.decks[currentDeckId].name
        : "";
    document.getElementById("complete-again").textContent = sessionStats.again;
    document.getElementById("complete-good").textContent = sessionStats.good;
    document.getElementById("complete-total").textContent = sessionStats.total;
    showScreen("complete");
    spawnConfetti();
    saveState();
}

function exitStudy() {
    showScreen("deck");
    openDeck(currentDeckId);
}

function spawnConfetti() {
    var colors = ["#D4A017", "#E8B82A", "#16A34A", "#0EA5E9", "#EA580C", "#DC2626"];
    for (var i = 0; i < 40; i++) {
        var el = document.createElement("div");
        el.className = "confetti-piece";
        el.style.cssText =
            "left:" +
            Math.random() * 100 +
            "%;background:" +
            colors[Math.floor(Math.random() * colors.length)] +
            ";width:" +
            (6 + Math.random() * 8) +
            "px;height:" +
            (6 + Math.random() * 8) +
            "px;border-radius:" +
            (Math.random() > 0.5 ? "50%" : "2px") +
            ";animation-duration:" +
            (2 + Math.random() * 2) +
            "s;animation-delay:" +
            Math.random() * 0.5 +
            "s;";
        document.body.appendChild(el);
        (function (element) {
            setTimeout(function () {
                if (element.parentNode) element.parentNode.removeChild(element);
            }, 5000);
        })(el);
    }
}

/* ===========================================================
   EXPORT & IMPORT PROGRESS
   =========================================================== */
function exportProgress() {
    var blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "anki-web-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast("Progress exported", "success");
}

function importProgress() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = function (e) {
        var file = e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function (ev) {
            try {
                var data = JSON.parse(ev.target.result);
                if (!data || !data.decks || !data.cards) throw new Error("Invalid");
                appState = Object.assign({}, appState, data);
                saveState();
                renderHome();
                showToast("Backup restored", "success");
            } catch (err) {
                showToast("Invalid backup file", "error");
            }
        };
        reader.readAsText(file);
    };
    input.click();
}

function checkDueCards() {
    var totalDue = 0;
    var deckIds = Object.keys(appState.decks);
    for (var i = 0; i < deckIds.length; i++) {
        var c = getDeckCounts(deckIds[i]);
        totalDue += c.review + c.learning;
    }
    document.title = totalDue > 0 ? "(" + totalDue + ") Anki Web" : "Anki Web";
}

/* ===========================================================
   KEYBOARD SHORTCUTS
   =========================================================== */
document.addEventListener("keydown", function (e) {
    // Close modal on Escape
    if (e.key === "Escape" && !document.getElementById("card-editor-modal").classList.contains("hidden")) {
        closeEditorModal();
        return;
    }
    var studyActive = document.getElementById("screen-study").classList.contains("active");
    if (!studyActive) return;
    if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (!answerRevealed) revealAnswer();
        else rateCard(3);
    } else if (answerRevealed) {
        if (e.key === "1") rateCard(1);
        else if (e.key === "2") rateCard(2);
        else if (e.key === "3") rateCard(3);
        else if (e.key === "4") rateCard(4);
    } else if (e.key === "Escape") {
        exitStudy();
    }
});

document.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.key === "d") {
        e.preventDefault();
        document.getElementById("debug-panel").classList.toggle("hidden");
    }
});

/* ===========================================================
   DRAG & DROP
   =========================================================== */
function initDragDrop() {
    var body = document.body;
    var dragCounter = 0;
    body.addEventListener("dragenter", function (e) {
        e.preventDefault();
        dragCounter++;
        body.classList.add("ring-2", "ring-accent/50", "ring-inset");
    });
    body.addEventListener("dragleave", function (e) {
        e.preventDefault();
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            body.classList.remove("ring-2", "ring-accent/50", "ring-inset");
        }
    });
    body.addEventListener("dragover", function (e) {
        e.preventDefault();
    });
    body.addEventListener("drop", function (e) {
        e.preventDefault();
        dragCounter = 0;
        body.classList.remove("ring-2", "ring-accent/50", "ring-inset");
        var files = e.dataTransfer.files;
        if (!files || files.length === 0) return;
        var file = files[0];
        if (!file.name.toLowerCase().endsWith(".apkg")) {
            showToast("Please drop an .apkg file", "error");
            return;
        }
        showLoading("Reading archive...");
        importApkg(file)
            .catch(function (err) {
                showToast("Failed to import: " + err.message, "error");
            })
            .finally(function () {
                hideLoading();
            });
    });
}

/* ===========================================================
   INITIALIZATION
   =========================================================== */
async function init() {
    loadState();
    initParticles();
    initDragDrop();
    renderHome();
    try {
        if (!sqlReady) {
            var SQL = await initSqlJs({
                locateFile: function (f) {
                    return "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/" + f;
                },
            });
            window._SQL = SQL;
            sqlReady = true;
            log("sql.js preloaded");
        }
    } catch (e) {
        log("sql.js preload failed", "warn");
    }
    checkDueCards();
    setInterval(checkDueCards, 60000);
}
init();
