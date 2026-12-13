#target photoshop
var GFP_SHIFT_LAUNCH = !!ScriptUI.environment.keyboardState.shiftKey;
/*
// BEGIN__HARVEST_EXCEPTION_ZSTRING
<javascriptresource>
<name>Group Face Picker (use SHIFT to view settings)</name>
<eventid>9a189321-e07f-40ff-8394-156a4bd48cf5</eventid>
<terminology><![CDATA[<< /Version 1
                       /Events <<
                       /9a189321-e07f-40ff-8394-156a4bd48cf5 [(Group Face Picker) <<
                       /gfpActionMarker [(action marker) /boolean]
                       >>]
                        >>
                     >> ]]></terminology>
</javascriptresource>
// END__HARVEST_EXCEPTION_ZSTRING
*/

var GFP_NAME = "Group Face Picker";
var GFP_UUID = "9a189321-e07f-40ff-8394-156a4bd48cf5";
var GFP_VERSION = "0.6.54"; // Python server compatibility
var GFP_CLIENT_VERSION = "0.6.54.17";
var GFP_DEFAULT_HOST = "127.0.0.1";
var GFP_DEFAULT_PORT_SEND = 6420;
var GFP_DEFAULT_PORT_LISTEN = 6421;
var GFP_API_HOST = GFP_DEFAULT_HOST;
var GFP_API_PORT_SEND = GFP_DEFAULT_PORT_SEND;
var GFP_API_PORT_LISTEN = GFP_DEFAULT_PORT_LISTEN;
var GFP_API_TIMEOUT = 10000;
var GFP_REQUEST_PREFIX = String((new Date()).getTime()) + "-" + String(Math.round(Math.random() * 1000000000));
var GFP_REQUEST_SEQUENCE = 0;
var GFP_JOB_TIMEOUT = 60 * 60 * 1000;
var GFP_PENDING_JOB_ID = "";
var GFP_PENDING_JOB_RESULT = null;
var GFP_PENDING_JOB_ERROR = null;
var GFP_PENDING_JOB_CANCELLED = false;
var GFP_PENDING_SETTINGS_JOB_ID = "";
var GFP_PENDING_SETTINGS_RESULT = null;
var GFP_PENDING_SETTINGS_ERROR = null;
var GFP_PENDING_SETTINGS_CANCELLED = false;
var GFP_SETTINGS_APPLY_HOST = "";
var GFP_SETTINGS_APPLY_PORT = 0;
var GFP_SERVER_START_OK = false;
var GFP_SERVER_START_ERROR = "";
var GFP_SERVER_START_RESPONSE = null;
var GFP_SERVER_START_CANCELLED = false;
var GFP_SERVER_START_TIMEOUT = 120000;
var GFP_LAST_SERVER_LAUNCHER = "";
var GFP_S2T = stringIDToTypeID;
var GFP_AM = new GFPActionManager();
var GFP_SETTINGS = gfpLoadConfig();
gfpApplyConfig(GFP_SETTINGS);

try {
    // Как в img2img helper: Shift действует только на текущий запуск.
    // Для Group Face Picker это короткий путь непосредственно к настройкам;
    // основной поиск/вставка в этот запуск не выполняются.
    if (GFP_SHIFT_LAUNCH || ScriptUI.environment.keyboardState.shiftKey || !GFP_AM.documentCount()) {
        gfpShowSettingsDialog();
    } else {
        gfpMain();
    }
} catch (e) {
    alert(gfpErrorText(e), GFP_NAME, true);
} finally {
    // Наличие playbackParameters заставляет Photoshop записывать запуск как
    // собственное Script Event в Actions, а не как безымянный Javascript шаг.
    gfpWritePlaybackParameters();
}

function gfpWritePlaybackParameters() {
    try {
        var desc = new ActionDescriptor();
        desc.putBoolean(GFP_S2T("gfpActionMarker"), GFP_UUID.length > 0);
        // Это тот же Photoshop-механизм, который затем доступен для чтения как
        // app.playbackParameters. Используем проверенную ExtendScript-форму
        // присваивания, применяемую при записи параметров Script Event.
        playbackParameters = desc;
        return true;
    } catch (e) {
        // Ошибка записи Action-параметра не должна ломать основную функцию.
        return false;
    }
}

function gfpMain() {
    // Полностью проверяем документ ДО любого обращения к Python-серверу.
    // gfpReadPhotoshopState() проверяет RGB, существующий исходный файл и
    // реальное активное выделение (включая случай Quick Mask).
    var state = gfpReadPhotoshopState();

    try {
        var ping = gfpEnsureServerAvailable();
        if (GFP_SERVER_START_CANCELLED) {
            gfpClearSelectionAfterCancel(state);
            return;
        }
        if (!ping || ping.type != "answer") {
            var startupDetails = GFP_LAST_SERVER_LAUNCHER ? ("\n\nПроверенный путь автозапуска:\n" + GFP_LAST_SERVER_LAUNCHER) : "";
            if (GFP_SERVER_START_ERROR) startupDetails += "\n\n" + GFP_SERVER_START_ERROR;
            if (confirm("Python-сервер не запущен или недоступен по текущему адресу. Время ожидания истекло. Запустите run_server.bat вручную." + startupDetails + "\n\nОткрыть настройки подключения?")) {
                // Чтение Quick Mask могло временно перевести документ в обычный
                // режим выделения. Настройки не должны оставлять документ изменённым.
                gfpRestoreQuickMaskState(state);
                gfpShowSettingsDialog();
                return;
            }
            throw new Error("Python-сервер недоступен. Запустите run_server.bat вручную и повторите запуск скрипта.");
        }
        if (ping.message && ping.message.version && String(ping.message.version) != GFP_VERSION) {
            throw new Error("Версия запущенного Python-сервера (" + String(ping.message.version) + ") не совпадает с версией JSX (" + GFP_VERSION + ").\n\nПерезапустите run_server.bat из этой же папки скрипта. Старый процесс сервера может оставаться запущенным после обновления файлов.");
        }

        var response = gfpApiRequest({
            command: "select",
            adaptive_placement: true,
            source_path: state.sourcePath,
            source_xmp: state.sourceXmp,
            doc_width: state.docWidth,
            doc_height: state.docHeight,
            selection: state.selection
        }, GFP_API_TIMEOUT);

        if (!response) {
            throw new Error("Python-сервер не ответил.");
        }
        if (response.type == "error") {
            throw new Error(response.message);
        }

        var result = null;
        if (response.type == "job") {
            GFP_PENDING_JOB_ID = String(response.message.job_id || "");
            GFP_PENDING_JOB_RESULT = null;
            GFP_PENDING_JOB_ERROR = null;
            GFP_PENDING_JOB_CANCELLED = false;
            if (!GFP_PENDING_JOB_ID) {
                throw new Error("Сервер не вернул идентификатор анализа.");
            }
            try {
                app.doForcedProgress("Инициализация модели распознавания лиц", "gfpPollSelectionJob();");
            } catch (progressError) {
                if (gfpIsUserCancelError(progressError)) {
                    GFP_PENDING_JOB_CANCELLED = true;
                    gfpCancelServerJob(GFP_PENDING_JOB_ID);
                } else {
                    throw progressError;
                }
            }
            if (GFP_PENDING_JOB_CANCELLED) {
                gfpClearSelectionAfterCancel(state);
                return;
            }
            if (GFP_PENDING_JOB_ERROR) {
                throw new Error(GFP_PENDING_JOB_ERROR);
            }
            result = GFP_PENDING_JOB_RESULT;
        } else if (response.type == "answer") {
            result = response.message;
        }

        if (!result || !result.previews || !result.previews.items || !result.query_id) {
            throw new Error("Сервер вернул неполный результат анализа.");
        }

        var payload = {
            app_name: GFP_NAME,
            version: GFP_CLIENT_VERSION,
            query_id: result.query_id,
            previews: result.previews,
            matches: result.matches,
            target: {
                document_id: state.documentId,
                source_path: state.sourcePath,
                doc_width: state.docWidth,
                doc_height: state.docHeight,
                selection: state.selection,
                selection_mask: state.selectionMask,
                quick_mask: state.quickMask
            }
        };

        var selectedIndex = -1;
        try {
            selectedIndex = gfpShowDialog(payload);
            if (selectedIndex >= 0) {
                var inserted = gfpInsertCandidate(payload, selectedIndex);
                if (inserted && payload.collect_statistics === true) {
                    gfpRecordPreference(payload, selectedIndex);
                }
            }
        } finally {
            gfpApiFire({ command: "release_query", query_id: payload.query_id });
        }

        // Отмена главного окна всегда оставляет целевой документ в нейтральном
        // состоянии: обычный режим (не Quick Mask) и без активного выделения.
        if (selectedIndex < 0) {
            gfpClearSelectionAfterCancel(state);
        }
    } catch (mainError) {
        // Любая ошибка после preflight, включая запуск/проверку сервера, не
        // должна оставлять Quick Mask в изменённом состоянии.
        gfpRestoreQuickMaskState(state);
        throw mainError;
    }
}

function gfpPollSelectionJob() {
    var started = (new Date()).getTime();
    var consecutiveNetworkFailures = 0;
    for (;;) {
        if ((new Date()).getTime() - started > GFP_JOB_TIMEOUT) {
            GFP_PENDING_JOB_ERROR = "Превышено время ожидания анализа и подготовки превью.";
            gfpCancelServerJob(GFP_PENDING_JOB_ID);
            return false;
        }

        var response = gfpApiRequest({ command: "job_status", job_id: GFP_PENDING_JOB_ID }, 1500);
        if (!response) {
            consecutiveNetworkFailures++;
            if (consecutiveNetworkFailures >= 2) {
                GFP_PENDING_JOB_ERROR = "Python-сервер дважды подряд не ответил во время подготовки превью.";
                gfpCancelServerJob(GFP_PENDING_JOB_ID);
                return false;
            }
            app.changeProgressText("Временный сбой связи с сервером; повтор запроса...");
            $.sleep(250);
            continue;
        }
        consecutiveNetworkFailures = 0;
        if (response.type == "error") {
            GFP_PENDING_JOB_ERROR = String(response.message || "Ошибка анализа.");
            return false;
        }

        var status = response.message || {};
        if (status.status == "done") {
            // One server poll produces one Photoshop progress update. Capture
            // the query first so Esc on this final update can release it.
            GFP_PENDING_JOB_RESULT = status.result;
            if (!gfpUpdateNativeProgress(1000, 1000, "Превью готовы.")) {
                GFP_PENDING_JOB_CANCELLED = true;
                try {
                    if (GFP_PENDING_JOB_RESULT && GFP_PENDING_JOB_RESULT.query_id) {
                        gfpApiFire({ command: "release_query", query_id: String(GFP_PENDING_JOB_RESULT.query_id) });
                    }
                } catch (_) {
                }
                return false;
            }
            return true;
        }
        if (status.status == "cancelled" || status.status == "cancelling") {
            GFP_PENDING_JOB_CANCELLED = true;
            return false;
        }
        if (status.status == "error") {
            GFP_PENDING_JOB_ERROR = String(status.error || "Ошибка анализа.");
            return false;
        }
        var progress = Math.max(0, Math.min(1, Number(status.progress) || 0));
        if (!gfpUpdateNativeProgress(Math.round(progress * 1000), 1000, String(status.text || "Подготовка превью лиц...") + " · " + Math.floor(((new Date()).getTime() - started) / 1000) + " с")) {
            GFP_PENDING_JOB_CANCELLED = true;
            gfpCancelServerJob(GFP_PENDING_JOB_ID);
            return false;
        }
        $.sleep(120);
    }
}

function gfpReadPhotoshopState() {
    var info = GFP_AM.documentInfo(true, false);
    var mode = info.mode;
    if (mode != GFP_S2T("RGBColor") && mode != GFP_S2T("RGBColorMode")) {
        throw new Error("Активный документ должен быть в режиме RGB.");
    }
    var sourceFile = info.file;
    if (!sourceFile || !sourceFile.exists) {
        throw new Error("Активный документ должен быть открыт из существующего файла на диске.");
    }
    var quickMaskActive = gfpGetBooleanDocumentProperty("quickMask");
    var quickMaskOuterBounds = null, quickMaskWasCleared = false;
    try {
        if (quickMaskActive) {
            try { quickMaskOuterBounds = GFP_AM.selectionBounds(); } catch (quickMaskBoundsError) {}
            GFP_AM.quickMask("clearEvent");
            quickMaskWasCleared = true;
        }
        var actualBounds = null;
        try { actualBounds = GFP_AM.selectionBounds(); }
        catch (selectionBoundsError) {}
        if (!actualBounds) throw new Error("Сначала выделите лицо прямоугольным выделением или через быструю маску.");
        var bounds = quickMaskOuterBounds || actualBounds;
        var selection = {left:Math.round(bounds.left), top:Math.round(bounds.top),
                         right:Math.round(bounds.right), bottom:Math.round(bounds.bottom)};
        if (selection.right <= selection.left || selection.bottom <= selection.top) throw new Error("Выделение пустое.");
        return {documentId:info.id, sourcePath:sourceFile.fsName,
                sourceXmp:gfpIsRawPath(sourceFile.fsName) ? GFP_AM.documentXmp() : "",
                docWidth:info.width, docHeight:info.height, selection:selection,
                selectionMask:true, quickMask:quickMaskActive};
    } catch (stateError) {
        if (quickMaskWasCleared) {
            try { GFP_AM.quickMask("set"); } catch (restoreQuickMaskError) {}
        }
        throw stateError;
    }
}

function gfpIsRawPath(path) {
    var name = String(path || "").toLowerCase();
    return /\.(cr2|cr3|nef|arw|dng|raf|rw2|orf)$/.test(name);
}


function gfpGetBooleanDocumentProperty(name) {
    var property = GFP_S2T(name);
    var d = GFP_AM.optionalProperty("document", name);
    try { return d ? d.getBoolean(property) : false; } catch (_) { return false; }
}


function gfpRestoreQuickMaskState(state) {
    if (!state || !state.quickMask) {
        return;
    }
    try {
        GFP_AM.selectDocument(state.documentId);
        if (!gfpGetBooleanDocumentProperty("quickMask")) {
            GFP_AM.quickMask("set");
        }
    } catch (e) {
        // Restoration is best-effort and must never hide the original error.
    }
}

function gfpClearSelectionAfterCancel(state) {
    if (!state) {
        return;
    }
    try {
        GFP_AM.selectDocument(state.documentId);

        // На момент показа главного окна Quick Mask обычно уже временно снята
        // gfpReadPhotoshopState(). Проверяем состояние повторно на случай, если
        // пользователь включил её вручную, пока окно скрипта было открыто.
        if (gfpGetBooleanDocumentProperty("quickMask")) {
            GFP_AM.quickMask("clearEvent");
        }

        GFP_AM.deselect();
    } catch (e) {
        // Отмена не должна порождать вторичную ошибку, если документ успели
        // закрыть или изменить его состояние во время показа окна.
    }
}

// Bounded contribution from face height; no rotation or anisotropic scaling.
function gfpEstimateFaceScale(eyeRatio, heightRatio) {
    if (!isFinite(eyeRatio) || !isFinite(heightRatio) || eyeRatio <= 0 || heightRatio <= 0) {
        throw new Error("Некорректные пропорции лица для масштабирования.");
    }
    var relativeHeight = heightRatio / eyeRatio;
    // Strong disagreement indicates pose/expression differences: use eyes only.
    if (relativeHeight < 0.8 || relativeHeight > 1.25) return eyeRatio;
    var weight = 0.25 * Math.max(0, 1 - Math.abs(Math.log(relativeHeight)) / Math.log(1.25));
    return eyeRatio * Math.exp(weight * Math.log(relativeHeight));
}

// Fit translation and optional uniform scale from existing landmarks only.
// Eyes dominate; robust auxiliary weights limit expression/pose influence.
function gfpFitFaceGeometry(source, target, baseScale, allowScale) {
    var fallback = { scale: baseScale, offsetX: 0, offsetY: 0 };
    if (!source || !target || source.length < 5 || target.length < 5) return fallback;
    if (!isFinite(baseScale) || baseScale <= 0) return fallback;
    var i, j;
    for (i = 0; i < 5; i++) {
        if (!source[i] || !target[i]) return fallback;
        for (j = 0; j < 2; j++) {
            if (!isFinite(Number(source[i][j])) || !isFinite(Number(target[i][j]))) return fallback;
        }
    }
    var sx = (Number(source[0][0]) + Number(source[1][0])) / 2;
    var sy = (Number(source[0][1]) + Number(source[1][1])) / 2;
    var tx = (Number(target[0][0]) + Number(target[1][0])) / 2;
    var ty = (Number(target[0][1]) + Number(target[1][1])) / 2;
    var eyeWidth = gfpDistance(Number(target[0][0]), Number(target[0][1]), Number(target[1][0]), Number(target[1][1]));
    var sourceWidth = gfpDistance(Number(source[0][0]), Number(source[0][1]), Number(source[1][0]), Number(source[1][1]));
    if (eyeWidth <= 1 || sourceWidth <= 1) return fallback;
    var p = [], q = [];
    for (i = 0; i < 5; i++) {
        p.push([Number(source[i][0]) - sx, Number(source[i][1]) - sy]);
        q.push([Number(target[i][0]) - tx, Number(target[i][1]) - ty]);
    }
    function eyeError(scale, dx, dy) {
        var sum = 0;
        for (var e = 0; e < 2; e++) {
            var ex = scale * p[e][0] + dx - q[e][0];
            var ey = scale * p[e][1] + dy - q[e][1];
            sum += ex * ex + ey * ey;
        }
        return Math.sqrt(sum / 2);
    }
    var baselineError = eyeError(baseScale, 0, 0);
    // A substantial angle/pose mismatch cannot be solved without rotation.
    if (baselineError > eyeWidth * 0.15) return fallback;
    var scale = baseScale, dx = 0, dy = 0;
    var baseWeights = [1, 1, 0.25, 0.125, 0.125];
    var auxiliaryUsed = false;
    for (var iteration = 0; iteration < 3; iteration++) {
        var weights = [], total = 0, px = 0, py = 0, qx = 0, qy = 0;
        auxiliaryUsed = false;
        for (i = 0; i < 5; i++) {
            var weight = baseWeights[i];
            if (i >= 2) {
                // Gate against the original eye fit, so rejected landmarks
                // cannot gain influence by pulling successive iterations.
                var initialResidual = gfpDistance(baseScale * p[i][0], baseScale * p[i][1], q[i][0], q[i][1]);
                var residual = gfpDistance(scale * p[i][0] + dx, scale * p[i][1] + dy, q[i][0], q[i][1]);
                var ratio = Math.max(initialResidual, residual) / (eyeWidth * 0.25);
                weight *= ratio >= 1 ? 0 : Math.pow(1 - ratio * ratio, 2);
                if (weight > 0.001) auxiliaryUsed = true;
            }
            weights.push(weight);
            total += weight;
            px += weight * p[i][0]; py += weight * p[i][1];
            qx += weight * q[i][0]; qy += weight * q[i][1];
        }
        if (!auxiliaryUsed) return fallback;
        px /= total; py /= total; qx /= total; qy /= total;
        scale = baseScale;
        if (allowScale) {
            // Regularize toward the established eye/height scale estimate.
            var prior = 2 * sourceWidth * sourceWidth;
            var numerator = prior * baseScale, denominator = prior;
            for (i = 0; i < 5; i++) {
                var ax = p[i][0] - px, ay = p[i][1] - py;
                numerator += weights[i] * (ax * (q[i][0] - qx) + ay * (q[i][1] - qy));
                denominator += weights[i] * (ax * ax + ay * ay);
            }
            scale = Math.max(baseScale * 0.95, Math.min(baseScale * 1.05, numerator / denominator));
        }
        dx = qx - scale * px; dy = qy - scale * py;
        var shift = Math.sqrt(dx * dx + dy * dy);
        var maxShift = eyeWidth * 0.03;
        if (shift > maxShift) { dx *= maxShift / shift; dy *= maxShift / shift; }
    }
    if (scale < 0.25 || scale > 4.0) return fallback;
    if (!isFinite(scale) || !isFinite(dx) || !isFinite(dy) ||
        eyeError(scale, dx, dy) > Math.min(eyeWidth * 0.15, baselineError + eyeWidth * 0.02)) return fallback;
    return { scale: scale, offsetX: dx, offsetY: dy };
}

function gfpPlanPlacement(item, allowRotation, width, height, sw, sh) {
    var source = [], raw = item.candidate_kps_normalized || [];
    var target = item.target_kps_offsets || item.target_eye_offsets || [];
    for (var i = 0; i < raw.length; i++) source.push([raw[i][0] * sw, raw[i][1] * sh]);
    if (source.length < 2 || target.length < 2)
        throw new Error("Сервер не вернул геометрию глаз для вставки.");
    var sx = (source[0][0] + source[1][0]) / 2, sy = (source[0][1] + source[1][1]) / 2;
    var tx = (target[0][0] + target[1][0]) / 2, ty = (target[0][1] + target[1][1]) / 2;
    var scaleEnabled = item.face_scale_match === true, scale = 1, eyeScale = 1;
    var body = item.alignToSurroundings === true;
    if (scaleEnabled && !body) {
        if (source.length < 5) throw new Error("Для подгонки масштаба нужны все пять точек лица.");
        var eyeWidth = gfpDistance(source[0][0], source[0][1], source[1][0], source[1][1]);
        var faceHeight = gfpDistance(sx, sy, (source[3][0]+source[4][0])/2, (source[3][1]+source[4][1])/2);
        var d = Number(item.target_face_width), h = Number(item.target_face_height);
        if (!(eyeWidth > 1 && faceHeight > 1 && d > 1 && h > 1))
            throw new Error("Не удалось надёжно рассчитать размер лица для масштабирования.");
        eyeScale = gfpEstimateFaceScale(d / eyeWidth, h / faceHeight);
        scale = eyeScale;
        if (!(scale >= .25 && scale <= 4)) throw new Error("Недопустимый масштаб лица.");
    }

    var faceAngle = Math.atan2(target[1][1]-target[0][1], target[1][0]-target[0][0]) -
        Math.atan2(source[1][1]-source[0][1], source[1][0]-source[0][0]);
    var angle = allowRotation && Math.abs(faceAngle) <= 5*Math.PI/180 ? faceAngle : 0;
    var fit = body ? {scale:1} : gfpFitFaceGeometry(source, target, scale, scaleEnabled);
    var plans = [], textures = item.texture_alignment || [];
    function addMatch(part, measured) {
        var points = [];
        for (var n = 0; n < part.source_normalized.length; n++)
            points.push([part.source_normalized[n][0]*sw, part.source_normalized[n][1]*sh]);
        var t = gfpFitMatchedPoints(points, part.target_offsets, fit.scale, scaleEnabled,
            allowRotation, source, target, part.weights, measured, body);
        if (!t) return;
        // A wide scale discrepancy needs a second, independent size cue.
        if (!body && measured && scaleEnabled && Math.abs(Math.log(t.scale / eyeScale)) > .18) {
            var heightRatio = Number(item.target_face_height) / faceHeight;
            var g = item.group_alignment, rx = Number(item.source_width)/sw, ry = Number(item.source_height)/sh;
            var groupScale = g && Math.abs(Math.log(rx/ry)) < .01 ? g.scale*Math.sqrt(rx*ry) : 0;
            if (Math.abs(Math.log(t.scale / heightRatio)) > .10 &&
                    !(groupScale > 0 && Math.abs(Math.log(t.scale / groupScale)) <= .10)) return;
        }
        t.edgeMatch = part.region == "joint" || part.region == "edge";
        plans.push(t);
    }
    for (i = 0; i < textures.length; i++)
        if (textures[i].region == "edge" || (!body && textures[i].region == "joint")) addMatch(textures[i], true);
    if (item.clothing_alignment) addMatch(item.clothing_alignment, false);
    for (i = 0; i < textures.length; i++)
        if (!body && textures[i].region == "face") addMatch(textures[i], true);
    function faceTransform(f, rotation) {
        return {sourceX:sx, sourceY:sy, targetX:tx+f.offsetX, targetY:ty+f.offsetY,
            scale:f.scale, angle:rotation};
    }
    if (body) {
        for (i = 0; i < textures.length; i++) {
            if (textures[i].region != "neck_shift") continue;
            var shift = gfpNeckShift(textures[i], sw, sh, item.target_face_width);
            if (shift) plans.push(shift);
        }
        var faceParts = item.autoFaceParts || [];
        for (i = 0; i < faceParts.length; i++) {
            var part = faceParts[i];
            if (part.region != "face" || part.source_normalized.length < 8) continue;
            var fp = [];
            for (var j = 0; j < part.source_normalized.length; j++)
                fp.push([part.source_normalized[j][0]*sw, part.source_normalized[j][1]*sh]);
            var span = gfpDistance(source[0][0],source[0][1],source[1][0],source[1][1]);
            var fs = scaleEnabled ? item.target_face_width/span : 1;
            var ft = gfpFitMatchedPoints(fp,part.target_offsets,fs,scaleEnabled,allowRotation,source,target,null,true,false);
            if (!ft) continue;
            // Compare displacement at three points across the neck and collar.
            var compatible = true, collar = plans[0], tolerance = Math.max(1,.065*item.target_face_width);
            if (collar) {
                for (j = -1; j <= 1; j++) {
                    var x = sx + j*.7*span, y = sy + (j == 0 ? 2.8 : 1.8)*span;
                    var a = gfpMapPlacementPoint(ft,x,y), b = gfpMapPlacementPoint(collar,x,y);
                    if (gfpDistance(a[0],a[1],b[0],b[1]) > tolerance) compatible = false;
                }
            }
            if (compatible) plans.unshift(ft);
        }
        plans.push(faceTransform({scale:1,offsetX:0,offsetY:0},0));
    } else {
        if (angle) plans.push(faceTransform(fit, angle));
        plans.push(faceTransform(fit, 0));
        plans.push(faceTransform({scale:scale, offsetX:0, offsetY:0}, 0));
    }

    for (i = 0; i < plans.length; i++) {
        var t = plans[i];
        try {
            var rect = t.angle ? gfpAffinePlacement(t, width, height, sw, sh) :
                gfpFacePlacement(t.sourceX, t.sourceY, t.targetX, t.targetY, t.scale, width, height, sw, sh);
            return {rect:rect, angle:t.angle, scale:t.scale, edgeMatch:t.edgeMatch === true};
        } catch (edgeError) {
            if (i == plans.length - 1) throw edgeError;
        }
    }
}

function gfpMapPlacementPoint(t,x,y) {
    var c = Math.cos(t.angle), s = Math.sin(t.angle);
    x -= t.sourceX; y -= t.sourceY;
    return [t.targetX + t.scale*(c*x-s*y), t.targetY + t.scale*(s*x+c*y)];
}

function gfpNeckShift(part, sw, sh, span) {
    var p = part.source_normalized, q = part.target_offsets, count = p.length;
    var tolerance = Math.max(.85, .022*span), offsets = [], best = null, bestCount = 0, bestError = Infinity;
    for (var i = 0; i < count; i++) offsets.push([q[i][0]-p[i][0]*sw, q[i][1]-p[i][1]*sh]);
    for (i = 0; i < count; i++) {
        var votes = 0, dx = 0, dy = 0, error = 0, spread = 0;
        for (var j = 0; j < count; j++) {
            var dist = gfpDistance(offsets[i][0],offsets[i][1],offsets[j][0],offsets[j][1]);
            if (dist > tolerance) continue;
            votes++; dx += offsets[j][0]; dy += offsets[j][1]; error += dist*dist;
            spread = Math.max(spread,gfpDistance(q[i][0],q[i][1],q[j][0],q[j][1]));
        }
        if (votes < Math.max(3,.7*count) || spread < .45*span) continue;
        if (votes > bestCount || (votes == bestCount && error < bestError)) {
            bestCount = votes; bestError = error;
            best = {sourceX:0,sourceY:0,targetX:dx/votes,targetY:dy/votes,scale:1,angle:0,
                edgeMatch:true};
        }
    }
    return best;
}

function gfpFacePlacement(eyeX, eyeY, targetX, targetY, scale, width, height, sourceWidth, sourceHeight) {
    var values = [eyeX, eyeY, targetX, targetY, scale, width, height, sourceWidth, sourceHeight];
    for (var i = 0; i < values.length; i++) {
        if (!isFinite(values[i])) throw new Error("Некорректные координаты лица.");
    }
    if (scale <= 0 || width <= 0 || height <= 0) throw new Error("Некорректный размер фрагмента.");
    var x = eyeX - targetX / scale;
    var y = eyeY - targetY / scale;
    if (x < 0 || y < 0 || x + width / scale > sourceWidth || y + height / scale > sourceHeight) {
        throw new Error("Точное совмещение требует фрагмент за пределами исходного кадра.");
    }
    // A small margin prevents edge gaps after fractional translation/resampling.
    var margin = Math.ceil(2 / Math.min(1, scale));
    var left = Math.max(0, Math.floor(x) - margin);
    var top = Math.max(0, Math.floor(y) - margin);
    var right = Math.min(sourceWidth, Math.ceil(x + width / scale) + margin);
    var bottom = Math.min(sourceHeight, Math.ceil(y + height / scale) + margin);
    return {left: left, top: top, right: right, bottom: bottom,
        offsetX: (left - x) * scale, offsetY: (top - y) * scale};
}

function gfpFitMatchedPoints(points, targets, scale, allowScale, allowRotation, eyes, targetEyes, weights, measured, body) {
    if (points.length < (measured ? 6 : 10) || points.length != targets.length) return null;
    for(var valid=0;valid<points.length;valid++){
        if(!points[valid]||!targets[valid]||!isFinite(points[valid][0]+points[valid][1]+targets[valid][0]+targets[valid][1]))return null;
    }
    var sx=0, sy=0, tx=0, ty=0, totalWeight=0, i;
    function weight(index) {
        var value=weights && weights.length==points.length ? Number(weights[index]) : 1;
        return isFinite(value) && value>0 ? Math.min(3,value) : 1;
    }
    for(i=0;i<points.length;i++){
        var wi=weight(i); totalWeight+=wi;
        sx+=wi*points[i][0];sy+=wi*points[i][1];tx+=wi*targets[i][0];ty+=wi*targets[i][1];
    }
    sx/=totalWeight;sy/=totalWeight;tx/=totalWeight;ty/=totalWeight;
    var dot=0,cross=0,den=0;
    for(i=0;i<points.length;i++){
        var x=points[i][0]-sx,y=points[i][1]-sy,u=targets[i][0]-tx,v=targets[i][1]-ty;
        var wi=weight(i); dot+=wi*(x*u+y*v);cross+=wi*(x*v-y*u);den+=wi*(x*x+y*y);
    }
    if(!(den>1))return null;
    var angle=allowRotation?Math.atan2(cross,dot):0;
    var fittedScale=allowScale?(dot*Math.cos(angle)+cross*Math.sin(angle))/den:scale;
    var minScale = measured || body ? .70 : .95, maxScale = measured || body ? 1.43 : 1.05;
    if(!isFinite(fittedScale)||fittedScale<.25||fittedScale>4||
        (!body && (fittedScale<scale*minScale||fittedScale>scale*maxScale))||Math.abs(angle)>(measured?18:8)*Math.PI/180)return null;
    var c=Math.cos(angle)*fittedScale,s=Math.sin(angle)*fittedScale,error=0;
    for(i=0;i<points.length;i++){
        var dx=tx+c*(points[i][0]-sx)-s*(points[i][1]-sy)-targets[i][0];
        var dy=ty+s*(points[i][0]-sx)+c*(points[i][1]-sy)-targets[i][1];
        error+=weight(i)*(dx*dx+dy*dy);
    }
    var d=gfpDistance(targetEyes[0][0],targetEyes[0][1],targetEyes[1][0],targetEyes[1][1]);
    if(!(d>1)||Math.sqrt(error/totalWeight)>(measured ? Math.max(.85,.035*d) : .05*d))return null;
    for(i=0;!body && i<2;i++){
        var ex=tx+c*(eyes[i][0]-sx)-s*(eyes[i][1]-sy);
        var ey=ty+s*(eyes[i][0]-sx)+c*(eyes[i][1]-sy);
        if(gfpDistance(ex,ey,targetEyes[i][0],targetEyes[i][1])>(body ? .95 : (measured ? .18 : .30))*d)return null;
    }
    return {sourceX:sx,sourceY:sy,targetX:tx,targetY:ty,scale:fittedScale,angle:angle};
}

function gfpAffinePlacement(transform, width, height, sourceWidth, sourceHeight) {
    var c=Math.cos(transform.angle),s=Math.sin(transform.angle),scale=transform.scale;
    var corners=[[0,0],[width,0],[width,height],[0,height]],left=sourceWidth,top=sourceHeight,right=0,bottom=0;
    for(var i=0;i<4;i++){
        var dx=(corners[i][0]-transform.targetX)/scale,dy=(corners[i][1]-transform.targetY)/scale;
        var x=transform.sourceX+c*dx+s*dy,y=transform.sourceY-s*dx+c*dy;
        left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
    if(!isFinite(left+top+right+bottom)||left<0||top<0||right>sourceWidth||bottom>sourceHeight)throw new Error("Поворот или уточнение по одежде выводит фрагмент за границы исходного кадра.");
    var margin=Math.ceil(2/Math.min(1,scale));
    left=Math.max(0,Math.floor(left)-margin);top=Math.max(0,Math.floor(top)-margin);
    right=Math.min(sourceWidth,Math.ceil(right)+margin);bottom=Math.min(sourceHeight,Math.ceil(bottom)+margin);
    var cx=(left+right)*.5-transform.sourceX,cy=(top+bottom)*.5-transform.sourceY;
    return {left:left,top:top,right:right,bottom:bottom,
        centerX:transform.targetX+scale*(c*cx-s*cy),centerY:transform.targetY+scale*(s*cx+c*cy)};
}

function gfpPreviewOrder(matches, items, mode) {
    function compareNames(a, b) {
        var left = String(matches[a].name || items[a].name || "").toLowerCase().match(/\d+|\D+/g) || [];
        var right = String(matches[b].name || items[b].name || "").toLowerCase().match(/\d+|\D+/g) || [];
        for (var n = 0; n < Math.min(left.length, right.length); n++) {
            var x = left[n], y = right[n];
            if (x == y) continue;
            if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
                var difference = Number(x) - Number(y);
                if (difference) return difference;
            } else return x < y ? -1 : 1;
        }
        if (left.length != right.length) return left.length - right.length;
        var wholeLeft = String(matches[a].name || "").toLowerCase();
        var wholeRight = String(matches[b].name || "").toLowerCase();
        return wholeLeft == wholeRight ? a - b : (wholeLeft < wholeRight ? -1 : 1);
    }
    function score(index) {
        var value = mode == "similarity" ? matches[index].similarity : items[index].recommendation_score;
        return value === null || value === undefined || !isFinite(Number(value)) ? null : Number(value);
    }
    var order = [];
    for (var i = 0; i < items.length; i++) order.push(i);
    order.sort(function (a, b) {
        if (mode != "filename") {
            var x = score(a), y = score(b);
            if (x === null && y !== null) return 1;
            if (y === null && x !== null) return -1;
            if (x !== null && y !== null && x != y) return y - x;
        }
        return compareNames(a, b);
    });
    return order;
}

function gfpShowDialog(payload) {
    var items = payload.previews && payload.previews.items ? payload.previews.items : [];
    if (!items.length || items.length != payload.matches.length) throw new Error("Сервер не вернул корректный набор превью.");
    // selectedIndex always refers to the server query, never a visual slot.
    var selectedIndex = -1, lastClickIndex = -1, lastClickTime = 0;
    var previewButtons = [], loadedImages = [], displayOrder = [];
    var initialIndex = 0, page = 0, pageSize = items.length, columns = 1;
    var busy = false, initializing = true;
    var recommendation = payload.previews.recommendation || {};
    var sortMode = String(payload.previews.preview_sort || GFP_SETTINGS.preview_sort || "filename");
    var requestedSize = Number(payload.previews.preview_size || GFP_SETTINGS.preview_size || 184);
    var thumbWidth = Number(payload.previews.thumb_width) || requestedSize;
    var screenWidth = 1280, screenHeight = 900;
    try {
        var screens = $.screens;
        var screen = screens[0];
        for (var sc = 0; sc < screens.length; sc++) if (screens[sc].primary) screen = screens[sc];
        screenWidth = screen.right - screen.left;
        screenHeight = screen.bottom - screen.top;
    } catch (screenError) {}
    for (var ri = 0; ri < items.length; ri++) if (items[ri].is_recommended === true) { initialIndex = ri; break; }

    function fixedSize(control, width, height) {
        // Release old constraints before increasing or decreasing a control.
        control.minimumSize = [0, 0];
        control.maximumSize = [100000, 100000];
        control.preferredSize = [width, height];
        control.minimumSize = [width, height];
        control.maximumSize = [width, height];
        control.alignment = ["left", "center"];
    }

    var w = new Window("dialog", String(payload.app_name) + " " + String(payload.version));
    w.orientation = "column"; w.alignChildren = ["fill", "top"]; w.spacing = 7; w.margins = 12;
    var topRow = w.add("group");
    topRow.orientation = "row"; topRow.alignChildren = ["left", "center"]; topRow.spacing = 8; topRow.margins = 0;
    var header = topRow.add("statictext", undefined, "Найдено кадров: " + items.length +
        (recommendation.status == "ok" && recommendation.label ? " · " + recommendation.label : ""));
    var settingsButton = topRow.add("button", undefined, "⚙");
    fixedSize(settingsButton, 34, 24); settingsButton.helpTip = "Глобальные настройки";

    var toolbar = w.add("group"); toolbar.orientation = "row"; toolbar.alignChildren = ["left", "center"]; toolbar.spacing = 8; toolbar.margins = 0;
    var sortTitle = toolbar.add("statictext", undefined, "Порядок:"); fixedSize(sortTitle, 55, 20);
    var dlSort = toolbar.add("dropdownlist"); fixedSize(dlSort, 185, 24);
    gfpPopulateValueDropdown(dlSort, [
        {label:"По порядку файлов", value:"filename"},
        {label:"По похожести", value:"similarity"},
        {label:"По удачности", value:"attractiveness"}
    ]);
    gfpRestoreValueDropdown(dlSort, sortMode, "filename");
    dlSort.helpTip = "Перестраивает сетку без нового поиска; выбранный кадр сохраняется. Без оценок модели используется порядок файлов.";
    var toolbarSpacer = toolbar.add("group");
    var sizeControls = toolbar.add("group");
    sizeControls.orientation = "row"; sizeControls.alignChildren = ["left", "center"];
    sizeControls.spacing = 6; sizeControls.margins = 0;
    fixedSize(sizeControls, 250, 24);
    var sizeTitle = sizeControls.add("statictext", undefined, "Размер:"); fixedSize(sizeTitle, 44, 20);
    var slSize = sizeControls.add("slider", undefined, requestedSize, 64, 320); fixedSize(slSize, 140, 20);
    var sizeLabel = sizeControls.add("statictext", undefined, requestedSize + " px"); fixedSize(sizeLabel, 54, 20);
    slSize.helpTip = "64–320 px. Превью обновляются после отпускания ползунка, без распознавания лиц.";

    var grid = w.add("group"); grid.orientation = "column"; grid.alignChildren = ["left", "top"]; grid.spacing = 6; grid.margins = 0;
    var pager = w.add("group"); pager.orientation = "row"; pager.alignment = ["center", "top"];
    var previousPage = pager.add("button", undefined, "‹"); fixedSize(previousPage, 32, 22);
    var pageLabel = pager.add("statictext", undefined, ""); pageLabel.preferredSize = [140, 20]; pageLabel.justify = "center";
    var nextPage = pager.add("button", undefined, "›"); fixedSize(nextPage, 32, 22);
    var divider = w.add("panel"); divider.preferredSize = [-1, 1];
    var status = w.add("statictext", undefined, ""); status.preferredSize = [-1, 20];
    status.helpTip = recommendation.message || "";
    var bottom = w.add("group"); bottom.orientation = "row"; bottom.alignChildren = ["left", "center"];
    bottom.spacing = 8; bottom.margins = 0;
    var placementTitle = bottom.add("statictext", undefined, "При вставке:");
    fixedSize(placementTitle, 100, 20);
    var placementOptionsWidth = 100;
    var chFaceScaleMatch = addPlacementOption("Подгонять размер лица", "face_scale_match", 180,
        "Равномерно подгоняет размер лица. Проверяет масштаб по совпавшим деталям снимков, при большой поправке также по высоте лица или соседям.");
    var chClothing = addPlacementOption("Учитывать шею и воротник", "align_clothing", 208,
        "Совмещает по лицу, если при этом воротник остаётся на месте. При расхождении использует одежду выбранного ребёнка. Снимите галочку для совмещения только по лицу.");
    var chRotation = addPlacementOption("Разрешить поворот", "allow_rotation", 154,
        "До 18° по совпавшим деталям снимков, до 8° по воротнику или до 5° по глазам. Если не хватает краёв исходного кадра, используется совмещение без поворота.");

    function addPlacementOption(label, key, width, tip) {
        var control = bottom.add("checkbox", undefined, label);
        fixedSize(control, width, 24);
        placementOptionsWidth += width;
        control.value = GFP_SETTINGS[key] === true;
        control.helpTip = tip + " Настройка сохраняется сразу после переключения.";
        control.onClick = function () {
            var previous = GFP_SETTINGS[key] === true;
            if (initializing || busy) { control.value = previous; return; }
            var value = control.value === true;
            if (value === previous) return;
            var config = gfpNormalizeConfig(GFP_SETTINGS);
            config[key] = value;
            try {
                // Save only locally; do not reconnect to the server or refresh previews.
                GFP_SETTINGS = gfpSaveConfig(config);
            } catch (saveError) {
                control.value = previous;
                alert("Не удалось сохранить настройку:\n" + gfpErrorText(saveError), GFP_NAME, true);
            }
        };
        return control;
    }
    var bottomSpacer = bottom.add("group"); bottomSpacer.alignment = ["fill", "center"];
    var actionButtons = bottom.add("group");
    actionButtons.orientation = "row"; actionButtons.alignChildren = ["left", "center"];
    actionButtons.spacing = 8; actionButtons.margins = 0; fixedSize(actionButtons, 270, 26);
    var insertButton = actionButtons.add("button", undefined, "Вставить выбранное", {name:"ok"});
    fixedSize(insertButton, 172, 26); insertButton.enabled = false;
    var cancelButton = actionButtons.add("button", undefined, "Отмена", {name:"cancel"}); fixedSize(cancelButton, 90, 26);
    var helper = w.add("statictext", undefined, "Стрелки — выбор · Enter — вставить · Двойной клик — вставить");
    try { helper.graphics.foregroundColor = helper.graphics.newBrush(helper.graphics.BrushType.SOLID_COLOR, [0.65, 0.65, 0.65, 1]); } catch (colorError) {}

    function visualPosition(index) {
        for (var p = 0; p < displayOrder.length; p++) if (displayOrder[p] == index) return p;
        return -1;
    }
    function resetClicks() { lastClickIndex = -1; lastClickTime = 0; }
    function clearImages() {
        for (var i = 0; i < previewButtons.length; i++) {
            // ScriptUI Image.image rejects null. Leave the native image intact;
            // removing its parent below releases the old control.
            previewButtons[i].gfpNormalImage = null; previewButtons[i].gfpSelectedImage = null;
        }
        previewButtons = [];
    }
    function imagePair(index) {
        if (loadedImages[index]) return loadedImages[index];
        var normal = new File(String(items[index].path)), selected = new File(String(items[index].selected_path || ""));
        if (!normal.exists || !selected.exists) throw new Error("Превью не найдено. Повторите поиск лица.");
        loadedImages[index] = { normal:ScriptUI.newImage(normal), selected:ScriptUI.newImage(selected) };
        return loadedImages[index];
    }
    function updateStatus() {
        if (selectedIndex < 0) { status.text = "Выберите кадр"; return; }
        var match = payload.matches[selectedIndex], item = items[selectedIndex];
        var score = Number(match.similarity);
        var text = String(match.name || item.name) + " · Кадр " + (visualPosition(selectedIndex) + 1) + " из " + items.length;
        if (isFinite(score)) text += " · Похожесть " + score.toFixed(3);
        if (match.is_active === true) text += " · Текущий кадр";
        if (item.is_recommended === true) text += " · Рекомендован моделью";
        status.text = text;
        status.helpTip = text + (recommendation.message ? "\n" + recommendation.message : "");
    }
    function refreshFrames() {
        for (var i = 0; i < previewButtons.length; i++) {
            var button = previewButtons[i], selected = button.gfpIndex == selectedIndex;
            if (button.gfpSelected != selected) {
                button.gfpSelected = selected;
                button.image = selected ? button.gfpSelectedImage : button.gfpNormalImage;
            }
        }
    }
    function pinSettingsButton() {
        // Apply the final position after ScriptUI's automatic layout. Using
        // the actual client width avoids retaining the previous grid width.
        var available = Math.max(0, Number(w.size.width || w.size[0]) - 24);
        topRow.size = [available, 24];
        header.size = [Math.max(0, available - 42), 20];
        header.location = [0, 2];
        settingsButton.size = [34, 24];
        settingsButton.location = [Math.max(0, available - 34), 0];
    }
    function rebuildGrid(followSelection) {
        clearImages();
        while (grid.children.length) grid.remove(grid.children[0]);
        var cellSize = thumbWidth + 8;
        var maxColumns = Math.max(1, Math.floor((screenWidth - 64) / (cellSize + 6)));
        columns = Math.max(1, Math.min(Number(payload.previews.columns) || 6, maxColumns, items.length));
        var rows = Math.max(1, Math.floor((screenHeight - 270) / (cellSize + 27)));
        pageSize = columns * rows;
        if (followSelection && selectedIndex >= 0) page = Math.floor(Math.max(0, visualPosition(selectedIndex)) / pageSize);
        page = Math.max(0, Math.min(Math.ceil(items.length / pageSize) - 1, page));
        var start = page * pageSize, end = Math.min(items.length, start + pageSize), row = null;
        for (var slot = start; slot < end; slot++) {
            if ((slot - start) % columns == 0) {
                row = grid.add("group"); row.orientation = "row"; row.alignChildren = ["left", "top"]; row.spacing = 6; row.margins = 0;
            }
            var index = displayOrder[slot], pair = imagePair(index);
            var cell = row.add("group"); cell.orientation = "column"; cell.alignChildren = ["center", "top"]; cell.spacing = 2; cell.margins = 0; cell.gfpIndex = index;
            var image = cell.add("image", undefined, pair.normal); image.gfpIndex = index;
            image.gfpNormalImage = pair.normal; image.gfpSelectedImage = pair.selected; image.gfpSelected = false;
            image.preferredSize = [cellSize, cellSize]; image.minimumSize = image.preferredSize; image.maximumSize = image.preferredSize;
            var filename = String(payload.matches[index].name || items[index].name || "").replace(/^.*[\\\/]/, "");
            var extension = filename.lastIndexOf("."); if (extension > 0) filename = filename.substring(0, extension);
            var caption = cell.add("statictext", undefined, filename.length > 22 ? filename.substring(0, 21) + "…" : filename);
            caption.justify = "center"; caption.preferredSize = [cellSize, 20]; caption.gfpIndex = index;
            var tip = String(payload.matches[index].name) + "\nПохожесть: " + Number(payload.matches[index].similarity).toFixed(3);
            if (items[index].recommendation_score !== null && items[index].recommendation_score !== undefined) tip += "\nОценка модели: " + Number(items[index].recommendation_score).toFixed(3);
            image.helpTip = tip; caption.helpTip = tip;
            previewButtons.push(image);
        }
        var pageCount = Math.ceil(items.length / pageSize);
        pager.visible = pageCount > 1; pager.maximumSize.height = pageCount > 1 ? 28 : 0;
        pageLabel.text = "Страница " + (page + 1) + " из " + pageCount;
        previousPage.enabled = page > 0; nextPage.enabled = page + 1 < pageCount;
        var width = Math.max(placementOptionsWidth + 270 + 5 * bottom.spacing, columns * (cellSize + 6) - 6);
        // Set all row widths afresh, including minimum/maximum bounds. A
        // previous large layout must not push fixed controls off a smaller one.
        fixedSize(header, width - 34 - topRow.spacing, 20);
        fixedSize(topRow, width, 24); topRow.alignment = ["fill", "top"];
        fixedSize(toolbarSpacer, Math.max(0, width - 55 - 185 - 250 - 3 * toolbar.spacing), 1);
        fixedSize(toolbar, width, 24); toolbar.alignment = ["fill", "top"];
        fixedSize(bottomSpacer, Math.max(0, width - placementOptionsWidth - 270 - 5 * bottom.spacing), 1);
        fixedSize(bottom, width, 26); bottom.alignment = ["fill", "top"];
        grid.preferredSize = [width, -1];
        fixedSize(status, width, 20); status.alignment = ["fill", "top"];
        refreshFrames(); updateStatus();
        w.layout.layout(true);
        var visibleRows = Math.ceil((end - start) / columns);
        w.size = [width + 24, visibleRows * (cellSize + 28) + 180 + (pageCount > 1 ? 28 : 0)];
        w.layout.resize();
        pinSettingsButton();
        if (!initializing) { w.center(); w.update(); }
    }
    function selectIndex(index) {
        if (busy || index < 0 || index >= items.length) return;
        selectedIndex = index;
        var newPage = Math.floor(visualPosition(index) / pageSize);
        if (newPage != page) { page = newPage; rebuildGrid(false); }
        refreshFrames();
        var active = payload.matches[index].is_active === true;
        if (active) { try { chFaceScaleMatch.active = true; } catch (focusError) {} }
        insertButton.enabled = !active;
        updateStatus();
        try { if (!active) insertButton.active = true; } catch (focusError) {}
        w.update();
    }
    function setBusy(value) {
        busy = value; toolbar.enabled = !value; grid.enabled = !value; settingsButton.enabled = !value;
        bottom.enabled = !value; pager.enabled = !value;
    }
    function rememberOptions(render) {
        var response = gfpApiRequest({command:"refresh_previews", query_id:payload.query_id,
            preview_size:requestedSize, preview_sort:sortMode, render:render}, 60000);
        if (!response || response.type != "answer" || !response.message) throw new Error(response && response.message ? String(response.message) : "Сервер не ответил при обновлении превью.");
        return response.message;
    }
    function saveLocalOptions() {
        GFP_SETTINGS.preview_size = requestedSize; GFP_SETTINGS.preview_sort = sortMode;
        try { gfpSaveConfig(GFP_SETTINGS); } catch (saveError) { status.helpTip += "\nНе удалось сохранить клиентские настройки: " + gfpErrorText(saveError); }
    }
    // Close only after a complete click, not while the mouse is held down.
    grid.addEventListener("click", function (event) {
        if (busy || event.button > 0) return;
        var control = event.target;
        while (control && control != grid) {
            if (typeof control.gfpIndex == "number") {
                event.preventDefault();
                event.stopPropagation();
                var index = Number(control.gfpIndex), now = (new Date()).getTime();
                var doubleClick = lastClickIndex == index && now - lastClickTime <= 650;
                lastClickIndex = index; lastClickTime = now;
                selectIndex(index);
                if (doubleClick && payload.matches[index].is_active !== true) w.close(1);
                return;
            }
            control = control.parent;
        }
    }, true);
    dlSort.onChange = function () {
        if (initializing || busy) return;
        var previous = sortMode;
        sortMode = gfpReadValueDropdown(dlSort, "filename"); resetClicks();
        try {
            displayOrder = gfpPreviewOrder(payload.matches, items, sortMode);
            rebuildGrid(true); rememberOptions(false); saveLocalOptions();
        }
        catch (error) {
            sortMode = previous; initializing = true;
            gfpRestoreValueDropdown(dlSort, previous, "filename"); initializing = false;
            displayOrder = gfpPreviewOrder(payload.matches, items, sortMode); rebuildGrid(true);
            alert("Не удалось сохранить порядок превью:\n" + gfpErrorText(error), GFP_NAME, true);
        }
    };
    slSize.onChanging = function () { sizeLabel.text = Math.max(64, Math.min(320, Math.round(Number(slSize.value) / 8) * 8)) + " px"; };
    slSize.onChange = function () {
        if (initializing || busy) return;
        var nextSize = Math.max(64, Math.min(320, Math.round(Number(slSize.value) / 8) * 8));
        slSize.value = nextSize; sizeLabel.text = nextSize + " px";
        if (nextSize == requestedSize) return;
        var previous = requestedSize, previousItems = items, previousPreviews = payload.previews;
        var previousThumb = thumbWidth, previousImages = loadedImages;
        requestedSize = nextSize; resetClicks();
        setBusy(true); status.text = "Обновление превью…"; w.update();
        try {
            var answer = rememberOptions(true);
            if (!answer.previews || answer.previews.items.length != items.length) throw new Error("Сервер вернул неполный набор превью.");
            for (var pi = 0; pi < answer.previews.items.length; pi++) {
                var updatedItem = answer.previews.items[pi];
                if (!new File(String(updatedItem.path)).exists || !new File(String(updatedItem.selected_path)).exists) {
                    throw new Error("Сервер подготовил превью, но файл недоступен Photoshop.");
                }
            }
            clearImages(); loadedImages = []; items = answer.previews.items; payload.previews = answer.previews;
            thumbWidth = Number(answer.previews.thumb_width); requestedSize = Number(answer.preview_size);
            displayOrder = gfpPreviewOrder(payload.matches, items, sortMode);
            rebuildGrid(true); saveLocalOptions();
        } catch (error) {
            requestedSize = previous; slSize.value = previous; sizeLabel.text = previous + " px";
            items = previousItems; payload.previews = previousPreviews; thumbWidth = previousThumb; loadedImages = previousImages;
            displayOrder = gfpPreviewOrder(payload.matches, items, sortMode);
            rebuildGrid(true);
            updateStatus(); alert("Не удалось обновить превью:\n" + gfpErrorText(error), GFP_NAME, true);
        } finally { setBusy(false); w.update(); }
    };
    previousPage.onClick = function () { resetClicks(); selectIndex(displayOrder[Math.max(0, (page - 1) * pageSize)]); };
    nextPage.onClick = function () { resetClicks(); selectIndex(displayOrder[Math.min(items.length - 1, (page + 1) * pageSize)]); };
    settingsButton.onClick = function () {
        var saved = gfpShowSettingsDialog();
        chFaceScaleMatch.value = GFP_SETTINGS.face_scale_match === true;
        chClothing.value = GFP_SETTINGS.align_clothing === true;
        chRotation.value = GFP_SETTINGS.allow_rotation === true;
        if (saved) {
            status.text = "Настройки сохранены. Для смены модели рекомендации повторите поиск лица."; w.update();
        }
    };
    insertButton.onClick = function () { if (!busy && selectedIndex >= 0 && payload.matches[selectedIndex].is_active !== true) w.close(1); };
    cancelButton.onClick = function () { selectedIndex = -1; w.close(2); };
    w.addEventListener("keydown", function (event) {
        if (busy || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        var key = event.keyName;
        // Let dropdown/slider use their native arrow keys.
        if (event.target == dlSort || event.target == slSize) return;
        if (key != "Left" && key != "Right" && key != "Up" && key != "Down") return;
        event.preventDefault(); event.stopPropagation(); resetClicks();
        var position = visualPosition(selectedIndex >= 0 ? selectedIndex : initialIndex), next = position, col = position % columns;
        if (key == "Left" && col > 0) next--;
        if (key == "Right" && col < columns - 1 && next + 1 < items.length) next++;
        if (key == "Up" && next >= columns) next -= columns;
        if (key == "Down" && (Math.floor(next / columns) + 1) * columns < items.length) next = Math.min(next + columns, items.length - 1);
        selectIndex(displayOrder[next]);
    }, true);
    displayOrder = gfpPreviewOrder(payload.matches, items, sortMode);
    selectedIndex = initialIndex;
    rebuildGrid(true); initializing = false;
    w.onShow = function () { pinSettingsButton(); selectIndex(initialIndex); };
    w.onResize = w.onResizing = function () { w.layout.resize(); pinSettingsButton(); };
    w.center();
    var dialogResult = w.show();
    payload.collect_statistics = GFP_SETTINGS.collect_statistics === true;
    payload.face_scale_match = GFP_SETTINGS.face_scale_match === true;
    clearImages(); loadedImages = [];
    return dialogResult == 1 ? selectedIndex : -1;
}

function gfpRecordPreference(payload, index) {
    try {
        var response = gfpApiRequest({
            command: "record_preference",
            query_id: payload.query_id,
            selected_index: index,
            collect_statistics: payload.collect_statistics === true,
            face_scale_match: payload.face_scale_match === true
        }, 5000);
        if (!response || response.type != "answer") {
            throw new Error(response && response.message ? String(response.message) : "Python-сервер не подтвердил запись.");
        }
        return true;
    } catch (e) {
        alert("Лицо успешно вставлено, но статистика для обучения не была сохранена.\n\n" + gfpErrorText(e), GFP_NAME, true);
        return false;
    }
}


// Photoshop access is isolated here, in the same AM-wrapper style as the
// accompanying Face alignment / Align and fit layers scripts. References are
// numeric IDs, never Photoshop DOM Document/Layer/Channel/HistoryState objects.
function GFPActionManager() {
    var s2t = GFP_S2T;
    this.getProperty = function (target, property, id, byIndex) {
        var r = new ActionReference();
        r.putProperty(s2t("property"), s2t(property));
        if (id !== undefined && id !== null) {
            if (byIndex) r.putIndex(s2t(target), Number(id));
            else r.putIdentifier(s2t(target), Number(id));
        } else r.putEnumerated(s2t(target), s2t("ordinal"), s2t("targetEnum"));
        return executeActionGet(r);
    };
    this.optionalProperty = function (target, property, id, byIndex) {
        try {
            var d = this.getProperty(target, property, id, byIndex);
            return d.hasKey(s2t(property)) ? d : null;
        } catch (e) { return null; }
    };
    this.documentCount = function () {
        return this.getProperty("application", "numberOfDocuments").getInteger(s2t("numberOfDocuments"));
    };
    this.documentID = function (index) {
        return this.getProperty("document", "documentID", index, index != null).getInteger(s2t("documentID"));
    };
    this.documentGeometry = function (id) {
        var am = this, key = s2t("resolution");
        var resolution = am.getProperty("document", "resolution", id).getUnitDoubleValue(key);
        function pixels(property) {
            var key = s2t(property), d = am.getProperty("document", property, id), value = d.getUnitDoubleValue(key);
            return d.getUnitDoubleType(key) == s2t("pixelsUnit") ? value : value * resolution / 72;
        }
        var width = pixels("width"), height = pixels("height");
        if (!(resolution > 0) || !(width > 0) || !(height > 0) || !isFinite(width) || !isFinite(height)) {
            throw new Error("Не удалось прочитать геометрию документа через AM.");
        }
        return {width:Math.round(width), height:Math.round(height), resolution:resolution};
    };
    this.documentInfo = function (readFile, readColor, id) {
        id = id == null ? this.documentID() : id;
        var info = this.documentGeometry(id);
        info.id = id;
        info.mode = this.getProperty("document", "mode", id).getEnumerationValue(s2t("mode"));
        if (readColor) {
            // Unknown color information must not enable the clipboard path.
            var depth = this.optionalProperty("document", "depth", id), profile = this.optionalProperty("document", "profile", id);
            info.depth = null;
            info.profile = null;
            try { if (depth) info.depth = depth.getInteger(s2t("depth")); } catch (_) {}
            try { if (profile) info.profile = profile.getString(s2t("profile")); } catch (_) {}
        }
        if (readFile) {
            var file = this.optionalProperty("document", "fileReference", id);
            info.file = file ? file.getPath(s2t("fileReference")) : null;
        }
        return info;
    };
    this.selectionBounds = function () {
        var key = s2t("selection"), d = this.optionalProperty("document", "selection");
        if (!d) return null;
        var b = d.getObjectValue(key);
        return {left:b.getUnitDoubleValue(s2t("left")), top:b.getUnitDoubleValue(s2t("top")),
                right:b.getUnitDoubleValue(s2t("right")), bottom:b.getUnitDoubleValue(s2t("bottom"))};
    };
    this.findDocument = function (path, knownIDs) {
        var count = this.documentCount();
        for (var i = 1; i <= count; i++) {
            // Query only the path and ID, not every property of every document.
            var id = this.documentID(i);
            if (knownIDs) knownIDs[String(id)] = true;
            var d = this.optionalProperty("document", "fileReference", id);
            if (d && gfpSamePath(d.getPath(s2t("fileReference")).fsName, path)) return {id:id};
        }
        return null;
    };
    this.selectDocument = function (id) {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putIdentifier(s2t("document"), Number(id));
        d.putReference(s2t("null"), r);
        executeAction(s2t("select"), d, DialogModes.NO);
        return Number(id);
    };
    this.open = function (file) {
        var d = new ActionDescriptor();
        d.putPath(s2t("target"), file);
        d.putBoolean(s2t("forceNotify"), false);
        executeAction(s2t("open"), d, DialogModes.NO);
        return {id:this.documentID()};
    };
    this.historyID = function () {
        var r = new ActionReference();
        r.putEnumerated(s2t("historyState"), s2t("ordinal"), s2t("targetEnum"));
        return executeActionGet(r).getInteger(s2t("ID"));
    };
    this.restoreHistory = function (id) {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putIdentifier(s2t("historyState"), Number(id));
        d.putReference(s2t("null"), r);
        executeAction(s2t("select"), d, DialogModes.NO);
    };
    this.crop = function (left, top, right, bottom) {
        var d = new ActionDescriptor(), b = new ActionDescriptor();
        b.putUnitDouble(s2t("left"), s2t("pixelsUnit"), left);
        b.putUnitDouble(s2t("top"), s2t("pixelsUnit"), top);
        b.putUnitDouble(s2t("right"), s2t("pixelsUnit"), right);
        b.putUnitDouble(s2t("bottom"), s2t("pixelsUnit"), bottom);
        d.putObject(s2t("to"), s2t("rectangle"), b);
        d.putUnitDouble(s2t("angle"), s2t("angleUnit"), 0);
        d.putBoolean(s2t("delete"), true);
        d.putEnumerated(s2t("cropAspectRatioModeKey"), s2t("cropAspectRatioModeClass"), s2t("pureAspectRatio"));
        executeAction(s2t("crop"), d, DialogModes.NO);
    };
    this.copyPixels = function () {
        var d = new ActionDescriptor();
        d.putString(s2t("copyHint"), "pixels");
        executeAction(s2t("copyEvent"), d, DialogModes.NO);
    };
    this.pastePixels = function () {
        var d = new ActionDescriptor();
        d.putEnumerated(s2t("antiAlias"), s2t("antiAliasType"), s2t("antiAliasNone"));
        d.putClass(s2t("as"), s2t("pixel"));
        executeAction(s2t("paste"), d, DialogModes.NO);
    };
    this.duplicateLayerTo = function (documentID) {
        var r = new ActionReference(), to = new ActionReference(), d = new ActionDescriptor();
        r.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        to.putIdentifier(s2t("document"), Number(documentID));
        d.putReference(s2t("null"), r);
        d.putReference(s2t("to"), to);
        d.putInteger(s2t("version"), 5);
        var result = executeAction(s2t("duplicate"), d, DialogModes.NO), key = s2t("layerID");
        if (result && result.hasKey(key)) {
            try { return result.getInteger(key); }
            catch (integerIDError) {
                var ids = result.getList(key);
                if (ids.count == 1) return ids.getInteger(0);
            }
        }
        // Photoshop activates a layer duplicated into the destination document.
        // Older builds do not return layerID in the action result.
        return null;
    };
    this.layerID = function () {
        return this.getProperty("layer", "layerID").getInteger(s2t("layerID"));
    };
    this.selectLayer = function (id) {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putIdentifier(s2t("layer"), Number(id));
        d.putReference(s2t("null"), r);
        d.putBoolean(s2t("makeVisible"), false);
        executeAction(s2t("select"), d, DialogModes.NO);
    };
    this.layerToFront = function () {
        var r = new ActionReference(), to = new ActionReference(), d = new ActionDescriptor();
        r.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        to.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("front"));
        d.putReference(s2t("null"), r);
        d.putReference(s2t("to"), to);
        d.putBoolean(s2t("adjustment"), false);
        d.putInteger(s2t("version"), 5);
        executeAction(s2t("move"), d, DialogModes.NO);
    };
    this.close = function () {
        var d = new ActionDescriptor();
        d.putEnumerated(s2t("saving"), s2t("yesNo"), s2t("no"));
        executeAction(s2t("close"), d, DialogModes.NO);
    };
    this.deselect = function () {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putProperty(s2t("channel"), s2t("selection"));
        d.putReference(s2t("null"), r);
        d.putEnumerated(s2t("to"), s2t("ordinal"), s2t("none"));
        executeAction(s2t("set"), d, DialogModes.NO);
    };
    this.saveSelection = function (name) {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putProperty(s2t("channel"), s2t("selection"));
        d.putReference(s2t("null"), r);
        d.putString(s2t("name"), name);
        executeAction(s2t("duplicate"), d, DialogModes.NO);
        return name;
    };
    this.loadSelection = function (name) {
        var r = new ActionReference(), from = new ActionReference(), d = new ActionDescriptor();
        r.putProperty(s2t("channel"), s2t("selection"));
        from.putName(s2t("channel"), name);
        d.putReference(s2t("null"), r);
        d.putReference(s2t("to"), from);
        executeAction(s2t("set"), d, DialogModes.NO);
    };
    this.deleteChannel = function (name) {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putName(s2t("channel"), name);
        d.putReference(s2t("null"), r);
        executeAction(s2t("delete"), d, DialogModes.NO);
    };
    this.selectRGB = function () {
        var r = new ActionReference(), d = new ActionDescriptor();
        r.putEnumerated(s2t("channel"), s2t("channel"), charIDToTypeID("RGB "));
        d.putReference(s2t("null"), r);
        d.putBoolean(s2t("makeVisible"), false);
        executeAction(s2t("select"), d, DialogModes.NO);
    };
    this.quickMask = function (eventName) {
        var ref = new ActionReference();
        ref.putProperty(s2t("property"), s2t("quickMask"));
        ref.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
        var desc = new ActionDescriptor();
        desc.putReference(s2t("null"), ref);
        executeAction(s2t(eventName), desc, DialogModes.NO);
    };
    this.transformLayer = function (scale, angle, offsetX, offsetY) {
        // Same center convention as Layer.transform in img2img helper.
        // One resampling pass for scale/rotation/translation together.
        if (!isFinite(scale) || scale <= 0 || !isFinite(angle) || !isFinite(offsetX) || !isFinite(offsetY)) {
            throw new Error("Недопустимые параметры трансформации слоя.");
        }
        var desc = new ActionDescriptor();
        var ref = new ActionReference();
        ref.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        desc.putReference(s2t("null"), ref);
        desc.putEnumerated(s2t("freeTransformCenterState"), s2t("quadCenterState"), s2t("QCSAverage"));
        var offset = new ActionDescriptor();
        offset.putUnitDouble(s2t("horizontal"), s2t("pixelsUnit"), offsetX);
        offset.putUnitDouble(s2t("vertical"), s2t("pixelsUnit"), offsetY);
        desc.putObject(s2t("offset"), s2t("offset"), offset);
        desc.putUnitDouble(s2t("width"), s2t("percentUnit"), scale*100);
        desc.putUnitDouble(s2t("height"), s2t("percentUnit"), scale*100);
        desc.putUnitDouble(s2t("angle"), s2t("angleUnit"), angle);
        executeAction(s2t("transform"), desc, DialogModes.NO);
    };
    this.layerBounds = function () {
        var key = s2t("bounds");
        var bounds = this.getProperty("layer", "bounds").getObjectValue(key);
        return {left:bounds.getUnitDoubleValue(s2t("left")),
                top:bounds.getUnitDoubleValue(s2t("top")),
                right:bounds.getUnitDoubleValue(s2t("right")),
                bottom:bounds.getUnitDoubleValue(s2t("bottom"))};
    };
    this.moveLayer = function (offsetX, offsetY) {
        if (!isFinite(offsetX) || !isFinite(offsetY)) throw new Error("Недопустимое смещение слоя.");
        if (offsetX == 0 && offsetY == 0) return;
        var ref = new ActionReference(), desc = new ActionDescriptor(), offset = new ActionDescriptor();
        ref.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        desc.putReference(s2t("null"), ref);
        offset.putUnitDouble(s2t("horizontal"), s2t("pixelsUnit"), offsetX);
        offset.putUnitDouble(s2t("vertical"), s2t("pixelsUnit"), offsetY);
        desc.putObject(s2t("to"), s2t("offset"), offset);
        executeAction(s2t("move"), desc, DialogModes.NO);
    };
    this.renameLayer = function (name) {
        var ref = new ActionReference(), desc = new ActionDescriptor(), layer = new ActionDescriptor();
        ref.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        desc.putReference(s2t("null"), ref);
        layer.putString(s2t("name"), name);
        desc.putObject(s2t("to"), s2t("layer"), layer);
        executeAction(s2t("set"), desc, DialogModes.NO);
    };
    this.closeDocument = function (doc) {
        this.selectDocument(doc);
        this.close();
    };
    this.makeSelectionMask = function () {
        var desc = new ActionDescriptor();
        desc.putClass(s2t("new"), s2t("channel"));
        var ref = new ActionReference();
        ref.putEnumerated(s2t("channel"), s2t("channel"), s2t("mask"));
        desc.putReference(s2t("at"), ref);
        desc.putEnumerated(s2t("using"), s2t("userMask"), s2t("revealSelection"));
        executeAction(s2t("make"), desc, DialogModes.NO);
    };
    this.makeSelection = function (rect) {
        var ref = new ActionReference(), desc = new ActionDescriptor(), bounds = new ActionDescriptor();
        ref.putProperty(s2t("channel"), s2t("selection"));
        desc.putReference(s2t("null"), ref);
        bounds.putUnitDouble(s2t("left"), s2t("pixelsUnit"), Number(rect.left));
        bounds.putUnitDouble(s2t("top"), s2t("pixelsUnit"), Number(rect.top));
        bounds.putUnitDouble(s2t("right"), s2t("pixelsUnit"), Number(rect.right));
        bounds.putUnitDouble(s2t("bottom"), s2t("pixelsUnit"), Number(rect.bottom));
        desc.putObject(s2t("to"), s2t("rectangle"), bounds);
        executeAction(s2t("set"), desc, DialogModes.NO);
    };
    this.flatten = function () {
        executeAction(s2t("flattenImage"), undefined, DialogModes.NO);
    };
    this.documentXmp = function () {
        var key = s2t("XMPMetadataAsUTF8"), d = this.optionalProperty("document", "XMPMetadataAsUTF8");
        return d ? d.getString(key) : "";
    };
}


function gfpInsertCandidate(payload, index) {
    if (index < 0 || index >= payload.matches.length) return false;

    var response = gfpApiRequest({
        command: "prepare_crop",
        match_texture: true,
        own_neckline: true,
        allow_rotation: GFP_SETTINGS.allow_rotation === true,
        align_clothing: GFP_SETTINGS.align_clothing === true,
        query_id: payload.query_id,
        index: index,
        face_scale_match: payload.face_scale_match === true
    }, 120000);
    if (!response || response.type != "answer" || !response.message) {
        throw new Error(response && response.type == "error" ? String(response.message) :
            "Python-сервер не ответил при подготовке фрагмента за 120 секунд. Повторите поиск лица.");
    }

    if (GFP_SETTINGS.align_clothing && !response.message.own_neckline)
        throw new Error("Для совмещения по собственной одежде обновите group_face_server.py и перезапустите сервер.");
    response.message.alignToSurroundings = GFP_SETTINGS.align_clothing === true;
    if (GFP_SETTINGS.align_clothing) {
        var facial = gfpApiRequest({command:"prepare_crop", query_id:payload.query_id, index:index,
            match_texture:true, own_neckline:true, align_clothing:false,
            allow_rotation:GFP_SETTINGS.allow_rotation === true, face_scale_match:payload.face_scale_match === true}, 120000);
        if (facial && facial.type == "answer" && facial.message)
            response.message.autoFaceParts = facial.message.texture_alignment;
    }
    var dialogs = app.displayDialogs, targetHistory = null, target = payload.target.document_id;
    var transaction = {savedSelection:null}, executionError = null, completed = false;
    var callback = "__gfpInsertHistory", previousCallback = $.global[callback];
    try {
        app.displayDialogs = DialogModes.NO;
        GFP_AM.selectDocument(target);
        targetHistory = GFP_AM.historyID();
        // Единственное обращение к DOM: AM не предоставляет suspendHistory.
        $.global[callback] = function () {
            try {
                completed = gfpInsertPrepared(payload, response.message, target, transaction, index);
            } catch (error) { executionError = error; }
        };
        app.activeDocument.suspendHistory("Замена лица", callback + "()");
        if (executionError) throw executionError;
        if (!completed) throw new Error("Вставка лица не завершена.");
        return true;
    } catch (error) {
        var recoveryErrors = [], targetRestored = false;
        if (targetHistory !== null) {
            try {
                GFP_AM.selectDocument(target);
                GFP_AM.restoreHistory(targetHistory);
                targetRestored = true;
            } catch (restoreTargetError) {
                recoveryErrors.push("Не удалось откатить целевой документ: " + gfpErrorText(restoreTargetError));
            }
        }
        if (transaction.savedSelection && !targetRestored) {
            try {
                GFP_AM.selectDocument(target);
                GFP_AM.loadSelection(transaction.savedSelection);
                GFP_AM.deleteChannel(transaction.savedSelection);
                GFP_AM.selectRGB();
            } catch (restoreSelectionError) {
                recoveryErrors.push("Не удалось восстановить выделение; временный канал сохранён, если он ещё существует: " + transaction.savedSelection);
            }
        }
        if (recoveryErrors.length) throw new Error(gfpErrorText(error) + "\n\n" + recoveryErrors.join("\n"));
        throw error;
    } finally {
        $.global[callback] = previousCallback;
        app.displayDialogs = dialogs;
    }
}

function gfpInsertPrepared(payload, item, target, transaction, index) {
    var sourceDocument = null, sourcePath = null, sourceHistory = null;
    var sourceWasAlreadyOpen = false, previouslyOpenIDs = {}, sourceOpenedByScript = false;
    var insertStage = "подготовка фрагмента";
    try {
        var targetGeometry = GFP_AM.documentInfo(false, true, target);
        var originalLayerID = GFP_AM.layerID();
        if (targetGeometry.width != Number(payload.target.doc_width) || targetGeometry.height != Number(payload.target.doc_height)) {
            throw new Error("Размер целевого документа изменился после анализа. Сделайте выделение заново и снова запустите JSX.");
        }

        // Используем открытый пользователем документ с несохранёнными правками
        // либо один раз открываем исходный файл обычным способом.
        insertStage = "открытие исходного документа";
        sourcePath = item.source_path;
        var sourceInfo = GFP_AM.findDocument(sourcePath, previouslyOpenIDs);
        sourceWasAlreadyOpen = !!sourceInfo;
        if (sourceWasAlreadyOpen) {
            GFP_AM.selectDocument(sourceInfo.id);
        } else {
            var sourceFile = new File(sourcePath);
            if (!sourceFile.exists) throw new Error("Файл-донор не найден: " + sourcePath);
            sourceOpenedByScript = true;
            sourceInfo = GFP_AM.open(sourceFile);
        }
        sourceDocument = sourceInfo.id;
        // If Photoshop reused an existing document after a missing path property,
        // it must not be closed or discarded as a newly opened donor.
        if (previouslyOpenIDs[String(sourceDocument)]) {
            sourceWasAlreadyOpen = true;
            sourceOpenedByScript = false;
        }
        if (sourceDocument == target) {
            sourceDocument = null;
            sourceOpenedByScript = false;
            throw new Error("Нельзя использовать целевой документ как файл-донор.");
        }
        if (sourceWasAlreadyOpen) sourceHistory = GFP_AM.historyID();
        insertStage = "чтение свойств исходного документа";
        sourceInfo = GFP_AM.documentInfo(false, true, sourceDocument);
        var openedSourceWidth = sourceInfo.width;
        var openedSourceHeight = sourceInfo.height;
        var analysisSourceWidth = Number(item.source_width);
        var analysisSourceHeight = Number(item.source_height);

        var expectedWidth = Number(payload.target.selection.right) - Number(payload.target.selection.left);
        var expectedHeight = Number(payload.target.selection.bottom) - Number(payload.target.selection.top);
        var cropLeft, cropTop, cropRight, cropBottom;
        var faceScaleEnabled = item.face_scale_match === true;
        if (!item.is_raw && (openedSourceWidth != analysisSourceWidth || openedSourceHeight != analysisSourceHeight)) {
            throw new Error("Размер открытого исходного кадра не совпадает с размером, использованным распознаванием.");
        }
        var plan, firstPlacementError;
        var planForOpenDocument = function () {
            return gfpPlanPlacement(item, GFP_SETTINGS.allow_rotation === true,
                expectedWidth, expectedHeight, openedSourceWidth, openedSourceHeight);
        };
        try { plan = planForOpenDocument(); }
        catch (error) { firstPlacementError = error; }
        // Only decode the collar again when the measured edge fit cannot be
        // used with the current settings or the actual bounds of the open RAW.
        if (item.clothing_deferred && (!plan || !plan.edgeMatch)) {
            var fallback = null;
            try {
                fallback = gfpApiRequest({command:"prepare_crop", query_id:payload.query_id,
                    index:index, align_clothing:true, face_scale_match:faceScaleEnabled}, 120000);
            } catch (requestError) {
                if (!plan) throw firstPlacementError || requestError;
            }
            if (fallback && fallback.type == "answer" && fallback.message && fallback.message.clothing_alignment) {
                item.clothing_alignment = fallback.message.clothing_alignment;
                plan = planForOpenDocument();
            }
        }
        if (!plan) throw firstPlacementError;
        var placement = plan.rect, faceScale = plan.scale, rotationDegrees = plan.angle * 180 / Math.PI;
        var affinePlacement = plan.angle ? placement : null;
        cropLeft = placement.left; cropTop = placement.top;
        cropRight = placement.right; cropBottom = placement.bottom;
        var sourceCropWidth = cropRight - cropLeft, sourceCropHeight = cropBottom - cropTop;
        var placementOffsetX = placement.offsetX, placementOffsetY = placement.offsetY;

        insertStage = "обрезка исходного фрагмента";
        GFP_AM.crop(cropLeft, cropTop, cropRight, cropBottom);

        var croppedGeometry = GFP_AM.documentGeometry();
        if (croppedGeometry.width != sourceCropWidth || croppedGeometry.height != sourceCropHeight) {
            throw new Error("Внутренняя проверка crop не пройдена: Photoshop изменил размер исходного фрагмента.");
        }

        // Preserve the established semantics exactly: crop first, then flatten.
        GFP_AM.flatten();
        var actualScale = faceScaleEnabled ? faceScale : 1.0;
        // For an unscaled, unrotated raster fragment, paste at the center of
        // its exact destination rectangle. Keep the crop margin and fitted
        // eye/clothing offset; the original face selection is only the mask.
        var pasteLeft = Math.round(Number(payload.target.selection.left) +
            (affinePlacement ? affinePlacement.centerX - sourceCropWidth * 0.5 : placementOffsetX));
        var pasteTop = Math.round(Number(payload.target.selection.top) +
            (affinePlacement ? affinePlacement.centerY - sourceCropHeight * 0.5 : placementOffsetY));
        var pasteRect = {left:pasteLeft, top:pasteTop,
                         right:pasteLeft + sourceCropWidth, bottom:pasteTop + sourceCropHeight};
        var sourceMode = sourceInfo.mode;
        // Retain the original duplicate path for out-of-canvas fragments and
        // nonmatching color modes/profiles/depths (clipboard conversion).
        var directPaste = actualScale == 1.0 && rotationDegrees == 0 &&
            pasteRect.left >= 0 && pasteRect.top >= 0 &&
            pasteRect.right <= targetGeometry.width && pasteRect.bottom <= targetGeometry.height &&
            (sourceMode == GFP_S2T("RGBColor") || sourceMode == GFP_S2T("RGBColorMode")) &&
            (sourceInfo.depth == 8 || sourceInfo.depth == 16) &&
            sourceInfo.depth == targetGeometry.depth && sourceInfo.profile !== null &&
            targetGeometry.profile !== null && sourceInfo.profile == targetGeometry.profile;
        var insertedLayerID = null;
        insertStage = "копирование слоя в целевой документ";
        if (directPaste) {
            GFP_AM.selectRGB();
            GFP_AM.makeSelection({left:0, top:0, right:sourceCropWidth, bottom:sourceCropHeight});
            GFP_AM.copyPixels();
        } else {
            insertedLayerID = GFP_AM.duplicateLayerTo(target);
        }

        if (sourceWasAlreadyOpen) {
            GFP_AM.selectDocument(sourceDocument);
            GFP_AM.restoreHistory(sourceHistory);
            sourceHistory = null;
            sourceDocument = null;
        } else {
            GFP_AM.closeDocument(sourceDocument);
            sourceDocument = null;
            sourceOpenedByScript = false;
            sourceHistory = null;
        }

        GFP_AM.selectDocument(target);
        if (!directPaste) {
            if (insertedLayerID !== null) GFP_AM.selectLayer(insertedLayerID);
            if (GFP_AM.layerID() == originalLayerID) throw new Error("Photoshop не создал новый слой при дублировании.");
            GFP_AM.layerToFront();
        }

        // Preserve the exact original selection (including Quick Mask and
        // feathering). The temporary paste rectangle must never become the mask.
        insertStage = "сохранение исходного выделения";
        if (payload.target.selection_mask || GFP_AM.selectionBounds()) {
            var selectionName = "GFP selection " + (new Date()).getTime() + " " + Math.round(Math.random() * 1000000000);
            transaction.savedSelection = selectionName;
            GFP_AM.saveSelection(selectionName);
            GFP_AM.deselect();
        }
        GFP_AM.selectRGB();

        if (directPaste) {
            insertStage = "вставка фрагмента по выделению";
            GFP_AM.makeSelection(pasteRect);
            GFP_AM.pastePixels();
            if (GFP_AM.layerID() == originalLayerID) throw new Error("Photoshop не создал новый слой при вставке.");
            GFP_AM.deselect();
            GFP_AM.layerToFront();
            var pasted = GFP_AM.layerBounds();
            if (Math.round(pasted.right-pasted.left) != sourceCropWidth ||
                    Math.round(pasted.bottom-pasted.top) != sourceCropHeight)
                throw new Error("Размер слоя после вставки отличается от размера скопированного фрагмента.");
            GFP_AM.moveLayer(pasteRect.left-pasted.left, pasteRect.top-pasted.top);
        } else {
            var layerBounds = GFP_AM.layerBounds();
            var layerWidth = layerBounds.right - layerBounds.left;
            var layerHeight = layerBounds.bottom - layerBounds.top;
            var initialCenterX = (layerBounds.left + layerBounds.right) * 0.5;
            var initialCenterY = (layerBounds.top + layerBounds.bottom) * 0.5;
            var finalCenterX, finalCenterY;
            if (affinePlacement) {
                finalCenterX = Number(payload.target.selection.left) + affinePlacement.centerX;
                finalCenterY = Number(payload.target.selection.top) + affinePlacement.centerY;
            } else {
                // Equivalent to the old TOPLEFT resize followed by translation,
                // but calculated from the original bounds before a single transform.
                finalCenterX = Number(payload.target.selection.left) + placementOffsetX + layerWidth * actualScale * 0.5;
                finalCenterY = Number(payload.target.selection.top) + placementOffsetY + layerHeight * actualScale * 0.5;
            }
            if (actualScale == 1.0 && rotationDegrees == 0) {
                if (Math.round(layerWidth) != sourceCropWidth || Math.round(layerHeight) != sourceCropHeight) {
                    throw new Error("Photoshop изменил размер вставленного слоя. Операция отменена: масштабирование выключено.");
                }
                insertStage = "позиционирование фрагмента";
                // Translation only: avoid a resampling transform at 100% scale.
                GFP_AM.moveLayer(finalCenterX - initialCenterX, finalCenterY - initialCenterY);
            } else {
                insertStage = "масштабирование, поворот и позиционирование фрагмента";
                GFP_AM.transformLayer(actualScale, rotationDegrees,
                    finalCenterX - initialCenterX, finalCenterY - initialCenterY);
                if (!affinePlacement) {
                    // A post-scale coverage check remains necessary. Translation
                    // does not affect dimensions, so no further bounds read is needed.
                    var transformedBounds = GFP_AM.layerBounds();
                    if (Math.round(transformedBounds.right - transformedBounds.left) < expectedWidth ||
                            Math.round(transformedBounds.bottom - transformedBounds.top) < expectedHeight) {
                        throw new Error("Photoshop округлил масштабированный слой меньше целевой области. Операция отменена.");
                    }
                }
            }
        }
        GFP_AM.renameLayer("Face from " + String(item.name));

        insertStage = "восстановление выделения для маски";
        if (transaction.savedSelection) {
            GFP_AM.loadSelection(transaction.savedSelection);
            GFP_AM.deleteChannel(transaction.savedSelection);
            transaction.savedSelection = null;
            GFP_AM.selectRGB();
        }
        if (payload.target.selection_mask) {
            insertStage = "создание маски слоя";
            GFP_AM.makeSelectionMask();
        }
        return true;
    } catch (insertError) {
        var recoveryErrors = [];
        try {
            // Если open завершился ошибкой уже после появления документа,
            // закрываем только найденный по точному пути новый донор.
            // Не повторяем открытие и не продолжаем импорт после ошибки.
            if (sourceOpenedByScript && sourceDocument === null) {
                var partialSource = GFP_AM.findDocument(sourcePath);
                if (partialSource && partialSource.id != payload.target.document_id && !previouslyOpenIDs[String(partialSource.id)]) {
                    sourceDocument = partialSource.id;
                }
            }
            if (sourceDocument !== null) {
                if (sourceWasAlreadyOpen && sourceHistory !== null) {
                    GFP_AM.selectDocument(sourceDocument);
                    GFP_AM.restoreHistory(sourceHistory);
                } else if (sourceOpenedByScript) {
                    GFP_AM.closeDocument(sourceDocument);
                }
            }
        } catch (restoreSourceError) {
            recoveryErrors.push("Не удалось восстановить или закрыть донор: " + gfpErrorText(restoreSourceError));
        }
        throw new Error("Этап вставки: " + insertStage + ".\n" + gfpErrorText(insertError) +
            (recoveryErrors.length ? "\n\n" + recoveryErrors.join("\n") : ""));
    }
}


function gfpDistance(x1, y1, x2, y2) {
    var dx = Number(x2) - Number(x1);
    var dy = Number(y2) - Number(y1);
    return Math.sqrt(dx * dx + dy * dy);
}

// Caller already selected the target document. Do not activate it a second time.


function gfpSamePath(left, right) {
    try {
        return String(new File(left).fsName).toLowerCase() == String(new File(right).fsName).toLowerCase();
    } catch (pathError) {
        return String(left).toLowerCase() == String(right).toLowerCase();
    }
}


function gfpApiRequest(payload, timeout) {
    return gfpApiRequestTo(GFP_API_HOST, GFP_API_PORT_SEND, payload, timeout);
}

function gfpApiRequestTo(host, port, payload, timeout) {
    var requestId = GFP_REQUEST_PREFIX + "-" + (++GFP_REQUEST_SEQUENCE);
    payload.reply_port = GFP_API_PORT_LISTEN;
    payload.request_id = requestId;
    var listener = new Socket(), sender = new Socket(), answer = null;
    var started = (new Date()).getTime();
    try {
        if (!listener.listen(GFP_API_PORT_LISTEN, "UTF-8")) {
            throw new Error("Не удалось открыть локальный порт ответа " + GFP_API_PORT_LISTEN + ". Возможно, другой экземпляр скрипта ещё выполняется.");
        }
        sender.timeout = Math.max(1, Math.min(3, Math.ceil(timeout / 1000)));
        if (!sender.open(String(host) + ":" + String(port), "UTF-8")) return null;
        if (!sender.writeln(gfpObjectToJSON(payload))) throw new Error("Не удалось отправить запрос Python-серверу.");
        sender.close();
        for (;;) {
            var remaining = timeout - ((new Date()).getTime() - started);
            if (remaining <= 0) return null;
            answer = listener.poll();
            if (answer != null) {
                answer.timeout = Math.max(1, Math.min(10, Math.ceil(remaining / 1000)));
                var line = answer.readln();
                answer.close(); answer = null;
                var response;
                try { response = eval("(" + line + ")"); }
                catch (e) { throw new Error("Некорректный ответ Python-сервера: " + e.message); }
                if (response && String(response.request_id || "") == requestId) return response;
                // Legacy servers can still identify themselves so the caller
                // can explain a version mismatch. Operational replies require
                // a matching ID; a delayed callback must not become a new answer.
                if (response && !response.request_id &&
                    (payload.command == "ping" || payload.command == "get_settings") &&
                    response.type == "answer" && response.message && response.message.version) return response;
            }
            $.sleep(5);
        }
    } finally {
        try { if (answer) answer.close(); } catch (answerCloseError) {}
        try { sender.close(); } catch (senderCloseError) {}
        try { listener.close(); } catch (listenerCloseError) {}
    }
}

function gfpApiFire(payload) {
    gfpApiFireTo(GFP_API_HOST, GFP_API_PORT_SEND, payload);
}

function gfpApiFireTo(host, port, payload) {
    try {
        payload.no_reply = true;
        var sender = new Socket();
        if (sender.open(String(host) + ":" + String(port), "UTF-8")) {
            sender.writeln(gfpObjectToJSON(payload));
            sender.close();
        }
    } catch (e) {
    }
}

function gfpIsUserCancelError(error) {
    try {
        if (Number(error.number) == 8007) return true;
    } catch (_) {
    }
    var text = gfpErrorText(error).toLowerCase();
    return text.indexOf("cancel") >= 0 || text.indexOf("отмен") >= 0;
}

function gfpUpdateNativeProgress(done, total, text) {
    if (text !== undefined && text !== null && String(text).length) {
        app.changeProgressText(String(text));
    }
    try {
        return app.updateProgress(Number(done), Number(total)) !== false;
    } catch (e) {
        if (gfpIsUserCancelError(e)) return false;
        throw e;
    }
}

function gfpCancelServerJob(jobId, host, port) {
    if (!jobId) return;
    gfpApiFireTo(host || GFP_API_HOST, port || GFP_API_PORT_SEND, { command: "cancel_job", job_id: String(jobId) });
}


function gfpClientStateFile() {
    // Путь локального launcher относится только к клиенту Photoshop и хранится
    // отдельно от рабочего gfp_config.json Python-сервера.
    return new File(app.preferencesFolder + "/gfp_client_state.json");
}

function gfpLoadClientState() {
    var file = gfpClientStateFile();
    if (!file.exists) {
        return { server_launcher_path: "", server_host: "", server_port: 0 };
    }
    try {
        file.encoding = "UTF-8";
        if (!file.open("r")) {
            return { server_launcher_path: "", server_host: "", server_port: 0 };
        }
        var content = file.read();
        file.close();
        var state = content ? eval("(" + content + ")") : {};
        return {
            server_launcher_path: String(state.server_launcher_path || ""),
            server_host: gfpTrimString(state.server_host || ""),
            server_port: Number(state.server_port || 0)
        };
    } catch (e) {
        try { file.close(); } catch (_) {}
        return { server_launcher_path: "", server_host: "", server_port: 0 };
    }
}

function gfpSaveClientState(state) {
    var file = gfpClientStateFile();
    var temp = new File(file.fsName + ".tmp");
    temp.encoding = "UTF-8";
    if (!temp.open("w")) {
        return false;
    }
    try {
        temp.write(gfpObjectToJSON({
            server_launcher_path: String(state.server_launcher_path || ""),
            server_host: gfpTrimString(state.server_host || ""),
            server_port: Number(state.server_port || 0)
        }));
    } finally {
        temp.close();
    }
    try {
        if (file.exists) {
            file.remove();
        }
        if (!temp.rename(file.name)) {
            if (!temp.copy(file.fsName)) {
                temp.remove();
                return false;
            }
            temp.remove();
        }
        var verify = gfpLoadClientState();
        return String(verify.server_launcher_path || "") == String(state.server_launcher_path || "") &&
            String(verify.server_host || "") == String(state.server_host || "") &&
            Number(verify.server_port || 0) == Number(state.server_port || 0);
    } catch (e) {
        try { temp.remove(); } catch (_) {}
        return false;
    }
}

function gfpRememberServerLauncherFromResponse(response) {
    try {
        if (!response || response.type != "answer" || !response.message || !response.message.run_server_path) {
            return;
        }
        var path = String(response.message.run_server_path);
        var launcher = new File(path);
        if (!launcher.exists || String(launcher.name).toLowerCase() != "run_server.bat") {
            return;
        }
        var state = gfpLoadClientState();
        if (String(state.server_launcher_path || "") != launcher.fsName || String(state.server_host || "") != String(GFP_API_HOST) || Number(state.server_port || 0) != Number(GFP_API_PORT_SEND)) {
            gfpSaveClientState({
                server_launcher_path: launcher.fsName,
                server_host: GFP_API_HOST,
                server_port: GFP_API_PORT_SEND
            });
        }
    } catch (e) {
    }
}

function gfpFindServerLauncher(state) {
    var candidates = [];
    var remembered = state && state.server_launcher_path ? String(state.server_launcher_path) : "";
    if (remembered) candidates.push(new File(remembered));
    // Fallback for the usual portable layout where JSX and run_server.bat are
    // kept together. This also lets a fresh local install autostart before the
    // first successful ping has written client_state.
    try {
        var scriptFile = new File($.fileName);
        candidates.push(new File(scriptFile.parent.fsName + "/run_server.bat"));
    } catch (_) {
    }
    for (var i = 0; i < candidates.length; i++) {
        try {
            if (candidates[i].exists && String(candidates[i].name).toLowerCase() == "run_server.bat") {
                return candidates[i];
            }
        } catch (_) {
        }
    }
    return null;
}

function gfpEnsureServerAvailable() {
    var ping = null;
    try {
        ping = gfpApiRequest({ command: "ping" }, 2500);
    } catch (e) {
        ping = null;
    }
    if (ping && ping.type == "answer") {
        gfpRememberServerLauncherFromResponse(ping);
        return ping;
    }

    GFP_SERVER_START_OK = false;
    GFP_SERVER_START_ERROR = "";
    GFP_SERVER_START_RESPONSE = null;
    GFP_SERVER_START_CANCELLED = false;
    GFP_LAST_SERVER_LAUNCHER = "";
    var host = String(GFP_API_HOST).toLowerCase();
    var saved = gfpLoadClientState();
    // A remote address must never start a server on the Photoshop computer.
    if (host == "127.0.0.1" || host == "localhost" || host == "::1") {
        var sameEndpoint = !saved.server_host ||
            (String(saved.server_host).toLowerCase() == host && Number(saved.server_port) == Number(GFP_API_PORT_SEND));
        var launcher = gfpFindServerLauncher(sameEndpoint ? saved : null);
        if (launcher) {
            GFP_LAST_SERVER_LAUNCHER = launcher.fsName;
            try {
                if (!launcher.execute()) {
                    GFP_SERVER_START_ERROR = "Не удалось запустить: " + launcher.fsName;
                    return null;
                }
            } catch (launchError) {
                GFP_SERVER_START_ERROR = gfpErrorText(launchError);
                return null;
            }
        }
    }
    try {
        app.doForcedProgress("Инициализация модели распознавания лиц", "gfpPollServerStartup();");
    } catch (progressError) {
        if (gfpIsUserCancelError(progressError)) {
            GFP_SERVER_START_CANCELLED = true;
        } else {
            GFP_SERVER_START_ERROR = gfpErrorText(progressError);
        }
    }
    if (!GFP_SERVER_START_OK) {
        return null;
    }
    // gfpPollServerStartup already received a successful ping. Reuse that
    // exact response instead of immediately issuing the same network request
    // a second time.
    return GFP_SERVER_START_RESPONSE;
}

function gfpPollServerStartup() {
    var startedAt = (new Date()).getTime();
    for (;;) {
        var elapsed = (new Date()).getTime() - startedAt;
        if (elapsed > GFP_SERVER_START_TIMEOUT) {
            GFP_SERVER_START_ERROR = "Превышено время ожидания запуска Python-сервера." +
                (GFP_LAST_SERVER_LAUNCHER ? (" Путь: " + GFP_LAST_SERVER_LAUNCHER) : "");
            return false;
        }
        var ping = null;
        try {
            ping = gfpApiRequest({ command: "ping" }, 1200);
        } catch (e) {
            ping = null;
        }
        if (ping && ping.type == "answer") {
            // The server is already verified at this point. Remember its launcher
            // even if the user presses Esc on the final progress update.
            gfpRememberServerLauncherFromResponse(ping);
            if (!gfpUpdateNativeProgress(1000, 1000, "Python-сервер готов.")) {
                GFP_SERVER_START_CANCELLED = true;
                return false;
            }
            GFP_SERVER_START_OK = true;
            GFP_SERVER_START_RESPONSE = ping;
            return true;
        }
        var progress = Math.min(950, Math.round((elapsed / GFP_SERVER_START_TIMEOUT) * 950));
        if (!gfpUpdateNativeProgress(progress, 1000, (GFP_LAST_SERVER_LAUNCHER ? "Запуск Python-сервера..." : "Ожидание Python-сервера (запустите run_server.bat вручную)..."))) {
            GFP_SERVER_START_CANCELLED = true;
            GFP_SERVER_START_ERROR = "";
            return false;
        }
        $.sleep(350);
    }
}

function gfpDefaultConfig() {
    return {
        server_host: GFP_DEFAULT_HOST,
        server_port: GFP_DEFAULT_PORT_SEND,
        preview_size: 184,
        cache_ttl_hours: 48,
        match_threshold: 0.28,
        compute_mode: "auto",
        scan_threads: 2,
        preview_threads: 2,
        analysis_quality: "balanced",
        group_boundary_search: false,
        face_scale_match: false,
        align_clothing: false,
        allow_rotation: false,
        collect_statistics: false,
        preview_sort: "filename",
        recommendation_model: "public"
    };
}

function gfpConfigFile() {
    // Это только клиентская копия настроек Photoshop: адрес подключения и
    // последнее подтверждённое состояние сервера. Python-сервер по-прежнему
    // хранит свой рабочий gfp_config.json рядом с group_face_server.py.
    // Разные имена файлов исключают два конкурирующих «gfp_config.json».
    return new File(app.preferencesFolder + "/gfp_client_config.json");
}

function gfpConfigBackupFile() {
    var file = gfpConfigFile();
    return new File(file.fsName + ".bak");
}

function gfpPreviousPreferencesConfigFile() {
    // Предыдущее пользовательское размещение. Используется только как источник
    // однократной миграции, когда gfp_client_config.json ещё не создан.
    return new File(app.preferencesFolder + "/gfp_config.json");
}

function gfpLegacyConfigFile() {
    // Самое старое размещение рядом с JSX. Если JSX установлен в Presets/Scripts,
    // этот файл может находиться в защищённой папке; только читаем, не пишем.
    var scriptFile = new File($.fileName);
    return new File(scriptFile.parent.fsName + "/gfp_config.json");
}

function gfpLegacyServerConfigFile() {
    // Если JSX уже был установлен отдельно от сервера, старый рабочий конфиг
    // можно найти по ранее запомненному run_server.bat.
    try {
        var state = gfpLoadClientState();
        var launcherPath = String(state.server_launcher_path || "");
        if (!launcherPath) return null;
        var launcher = new File(launcherPath);
        if (!launcher.exists) return null;
        return new File(launcher.parent.fsName + "/gfp_config.json");
    } catch (_) {
        return null;
    }
}

function gfpTrimString(value) {
    return String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "");
}

function gfpBooleanValue(value, fallbackValue) {
    if (value === true) return true;
    if (value === false) return false;
    if (typeof value == "number") return value != 0;
    var text = gfpTrimString(value).toLowerCase();
    if (text == "true" || text == "1" || text == "yes" || text == "on") return true;
    if (text == "false" || text == "0" || text == "no" || text == "off" || text == "") return false;
    return fallbackValue === true;
}

function gfpNormalizeConfig(raw) {
    var cfg = gfpDefaultConfig();
    if (raw) {
        for (var key in raw) {
            if (raw.hasOwnProperty(key)) {
                cfg[key] = raw[key];
            }
        }
    }
    cfg.server_host = gfpTrimString(cfg.server_host || GFP_DEFAULT_HOST) || GFP_DEFAULT_HOST;
    cfg.server_port = Math.floor(Number(cfg.server_port || GFP_DEFAULT_PORT_SEND));
    if (!isFinite(cfg.server_port) || cfg.server_port < 1 || cfg.server_port > 65535) {
        cfg.server_port = GFP_DEFAULT_PORT_SEND;
    }
    cfg.preview_size = Number(cfg.preview_size || 184);
    if (!isFinite(cfg.preview_size)) cfg.preview_size = 184;
    cfg.preview_size = Math.max(64, Math.min(320, Math.round(cfg.preview_size / 8) * 8));
    cfg.cache_ttl_hours = Number(cfg.cache_ttl_hours || 48);
    if (!isFinite(cfg.cache_ttl_hours)) cfg.cache_ttl_hours = 48;
    cfg.cache_ttl_hours = Math.max(12, Math.min(168, Math.round(cfg.cache_ttl_hours)));
    cfg.match_threshold = Number(cfg.match_threshold || 0.28);
    if (!isFinite(cfg.match_threshold)) cfg.match_threshold = 0.28;
    cfg.match_threshold = Math.max(0.10, Math.min(0.60, cfg.match_threshold));
    cfg.compute_mode = gfpTrimString(cfg.compute_mode || "auto").toLowerCase();
    if (cfg.compute_mode != "auto" && cfg.compute_mode != "cpu" && cfg.compute_mode != "gpu") {
        cfg.compute_mode = "auto";
    }
    cfg.scan_threads = Math.round(Number(cfg.scan_threads || 2));
    if (!isFinite(cfg.scan_threads)) cfg.scan_threads = 2;
    cfg.scan_threads = Math.max(1, Math.min(4, cfg.scan_threads));
    cfg.preview_threads = Math.round(Number(cfg.preview_threads || 2));
    if (!isFinite(cfg.preview_threads)) cfg.preview_threads = 2;
    cfg.preview_threads = Math.max(1, Math.min(8, cfg.preview_threads));
    cfg.analysis_quality = gfpTrimString(cfg.analysis_quality || "balanced").toLowerCase();
    if (cfg.analysis_quality != "fast" && cfg.analysis_quality != "balanced" && cfg.analysis_quality != "accurate") {
        cfg.analysis_quality = "balanced";
    }
    cfg.group_boundary_search = gfpBooleanValue(cfg.group_boundary_search, false);
    cfg.face_scale_match = gfpBooleanValue(cfg.face_scale_match, false);
    cfg.align_clothing = gfpBooleanValue(cfg.align_clothing, false);
    cfg.allow_rotation = gfpBooleanValue(cfg.allow_rotation, false);
    cfg.collect_statistics = gfpBooleanValue(cfg.collect_statistics, false);
    cfg.preview_sort = gfpTrimString(cfg.preview_sort || "filename").toLowerCase();
    if (cfg.preview_sort != "filename" && cfg.preview_sort != "similarity" && cfg.preview_sort != "attractiveness") {
        cfg.preview_sort = "filename";
    }
    cfg.recommendation_model = gfpTrimString(cfg.recommendation_model || "public").toLowerCase();
    if (cfg.recommendation_model != "off" && cfg.recommendation_model != "public" && cfg.recommendation_model != "personal" && cfg.recommendation_model != "combined") {
        cfg.recommendation_model = "public";
    }
    return cfg;
}

function gfpReadConfigFile(file) {
    if (!file || !file.exists) return null;
    try {
        file.encoding = "UTF-8";
        if (!file.open("r")) return null;
        var content = file.read();
        file.close();
        if (!content) return null;
        return gfpNormalizeConfig(eval("(" + content + ")"));
    } catch (e) {
        try { file.close(); } catch (_) {}
        return null;
    }
}

function gfpLoadConfig() {
    var primary = gfpConfigFile();
    if (primary.exists) {
        var current = gfpReadConfigFile(primary);
        if (current) return current;
        // Если новый файл существует, но повреждён, старый migration-source
        // не должен внезапно «воскреснуть». Сначала используем его backup.
        var backup = gfpReadConfigFile(gfpConfigBackupFile());
        if (backup) return backup;
        return gfpDefaultConfig();
    }

    // Миграция выполняется только при реальном отсутствии нового файла:
    // сначала берём более новое пользовательское размещение в preferences
    // Photoshop, затем старый файл рядом с JSX.
    var candidates = [gfpPreviousPreferencesConfigFile(), gfpLegacyServerConfigFile(), gfpLegacyConfigFile()];
    for (var i = 0; i < candidates.length; i++) {
        var migrated = gfpReadConfigFile(candidates[i]);
        if (!migrated) continue;
        try {
            return gfpSaveConfig(migrated);
        } catch (_) {
            return migrated;
        }
    }
    return gfpDefaultConfig();
}

function gfpSaveConfig(config) {
    var file = gfpConfigFile();
    var backup = gfpConfigBackupFile();
    var temp = new File(file.fsName + ".tmp");
    var cfg = gfpNormalizeConfig(config);
    try { if (temp.exists) temp.remove(); } catch (_) {}
    temp.encoding = "UTF-8";
    if (!temp.open("w")) {
        throw new Error("Не удалось сохранить временный файл настроек: " + temp.fsName);
    }
    try {
        temp.write(gfpObjectToJSON(cfg));
    } finally {
        temp.close();
    }

    // Сохраняем последнюю рабочую клиентскую копию до замены primary.
    if (file.exists) {
        try { if (backup.exists) backup.remove(); } catch (_) {}
        if (!file.copy(backup.fsName)) {
            try { temp.remove(); } catch (_) {}
            throw new Error("Не удалось создать резервную копию настроек: " + backup.fsName);
        }
        if (!file.remove()) {
            try { temp.remove(); } catch (_) {}
            throw new Error("Не удалось заменить файл настроек: " + file.fsName);
        }
    }

    var installed = temp.rename(file.name);
    if (!installed) {
        installed = temp.copy(file.fsName);
        try { temp.remove(); } catch (_) {}
    }
    if (!installed) {
        try {
            if (!file.exists && backup.exists) backup.copy(file.fsName);
        } catch (_) {}
        throw new Error("Не удалось завершить сохранение настроек: " + file.fsName);
    }

    var verified = gfpReadConfigFile(file);
    if (!verified || !gfpSameConfigValues(cfg, verified, true)) {
        try {
            if (file.exists) file.remove();
            if (backup.exists) backup.copy(file.fsName);
        } catch (_) {}
        throw new Error("Проверка локального файла настроек не пройдена.");
    }
    return verified;
}

function gfpApplyConfig(config) {
    GFP_SETTINGS = gfpNormalizeConfig(config);
    GFP_API_HOST = String(GFP_SETTINGS.server_host);
    GFP_API_PORT_SEND = Number(GFP_SETTINGS.server_port);
}

function gfpDropdownItemValue(item) {
    if (item === null || item === undefined) return "";
    try {
        if (item.controlValue !== undefined) return String(item.controlValue);
    } catch (_) {
    }
    try { return String(item.text || ""); } catch (_) { return ""; }
}

function gfpPopulateValueDropdown(control, definitions) {
    if (!control) return control;
    definitions = definitions instanceof Array ? definitions : [];
    for (var i = 0; i < definitions.length; i++) {
        var def = definitions[i] || {};
        var item = control.add("item", String(def.label || def.value || ""));
        item.controlValue = String(def.value || "");
    }
    return control;
}

function gfpRestoreValueDropdown(control, savedValue, fallbackValue) {
    if (!control || !control.items) return "";
    var wanted = String(savedValue === undefined || savedValue === null ? "" : savedValue);
    var fallback = String(fallbackValue === undefined || fallbackValue === null ? "" : fallbackValue);
    var selected = null;
    var i;
    for (i = 0; i < control.items.length; i++) {
        if (gfpDropdownItemValue(control.items[i]) == wanted) {
            selected = control.items[i];
            break;
        }
    }
    if (!selected && fallback) {
        for (i = 0; i < control.items.length; i++) {
            if (gfpDropdownItemValue(control.items[i]) == fallback) {
                selected = control.items[i];
                break;
            }
        }
    }
    if (!selected && control.items.length) selected = control.items[0];
    control.selection = selected;
    return gfpReadValueDropdown(control, fallback);
}

function gfpReadValueDropdown(control, fallbackValue) {
    if (control && control.selection !== null && control.selection !== undefined) {
        var value = gfpDropdownItemValue(control.selection);
        if (value) return value;
    }
    return String(fallbackValue === undefined || fallbackValue === null ? "" : fallbackValue);
}

function gfpShowSettingsDialog() {
    var localCurrent = gfpLoadConfig();
    var current = localCurrent;
    var oldHost = GFP_API_HOST;
    var oldPort = GFP_API_PORT_SEND;
    var liveEngine = null;
    var liveRecommendationBackends = null;
    var liveAvailable = false;
    try {
        var live = gfpApiRequestTo(oldHost, oldPort, { command: "get_settings" }, 3000);
        if (live && live.type == "answer" && live.message && live.message.settings) {
            liveAvailable = true;
            gfpRememberServerLauncherFromResponse(live);
            if (live.message.version && String(live.message.version) != GFP_VERSION) {
                throw new Error("Запущен Python-сервер версии " + String(live.message.version) + ", а JSX имеет версию " + GFP_VERSION + ". Перезапустите run_server.bat перед изменением настроек.");
            }
            var serverSettings = gfpNormalizeConfig(live.message.settings);
            // Statistics collection is a Photoshop-side opt-in shown only in
            // this Settings dialog. Preserve the local value while importing
            // the other live server settings; Save synchronizes it back.
            serverSettings.collect_statistics = localCurrent.collect_statistics === true;
            // face_scale_match is an operational Photoshop-side option shown in
            // the chooser, not a server setting. Preserve the client value.
            serverSettings.face_scale_match = localCurrent.face_scale_match === true;
            serverSettings.align_clothing = localCurrent.align_clothing === true;
            serverSettings.allow_rotation = localCurrent.allow_rotation === true;
            current = gfpNormalizeConfig(serverSettings);
            liveEngine = live.message.engine || null;
            liveRecommendationBackends = live.message.recommendation_backends || null;
            // Сервер является источником истины для рабочих параметров, но адрес,
            // по которому Photoshop уже успешно к нему подключился, остаётся
            // клиентским endpoint. Это важно для удалённого сервера, который
            // может слушать 0.0.0.0, а Photoshop подключается к его LAN-IP.
            current.server_host = localCurrent.server_host;
            current.server_port = localCurrent.server_port;
            // Synchronize live server-controlled values in memory, but do not
            // rewrite the client config merely because Settings was opened.
            // Persist only after Save; Cancel stays disk-I/O free.
            gfpApplyConfig(current);
            oldHost = GFP_API_HOST;
            oldPort = GFP_API_PORT_SEND;
            live.message.settings = serverSettings;
        }
    } catch (liveError) {
        if (liveError && liveError.message && String(liveError.message).indexOf("Перезапустите run_server.bat") >= 0) {
            alert(String(liveError.message), GFP_NAME, true);
            return false;
        }
    }

    var w = new Window("dialog", GFP_NAME + " — настройки");
    w.orientation = "column";
    w.alignChildren = ["fill", "top"];
    w.spacing = 6;
    w.margins = 12;

    function addLabeledEdit(parent, labelText, valueText, editWidth) {
        var group = parent.add("group");
        group.orientation = "row";
        group.alignChildren = ["left", "center"];
        group.spacing = 8;
        var label = group.add("statictext", undefined, labelText);
        label.preferredSize = [230, 20];
        var edit = group.add("edittext", undefined, valueText);
        edit.preferredSize = [editWidth || 220, 24];
        return edit;
    }

    var serverPanel = w.add("panel", undefined, "Сервер");
    serverPanel.orientation = "column";
    serverPanel.alignChildren = ["fill", "top"];
    serverPanel.margins = 8;
    serverPanel.spacing = 5;
    var edServerHost = addLabeledEdit(serverPanel, "Адрес сервера", String(current.server_host), 220);
    var edPort = addLabeledEdit(serverPanel, "Порт сервера", String(current.server_port), 100);
    var rememberedLauncher = gfpLoadClientState();
    edServerHost.helpTip = "Локально: 127.0.0.1. По сети — IP или имя компьютера сервера. Фотографии должны быть доступны серверу по тому же пути.\n" +
        (rememberedLauncher.server_launcher_path ?
            "Автозапуск: " + String(rememberedLauncher.server_launcher_path) :
            "Один раз запустите run_server.bat и JSX, чтобы сохранить путь автозапуска.");
    edPort.helpTip = "После изменения адреса или порта перезапустите сервер.";

    var performancePanel = w.add("panel", undefined, "Производительность распознавания");
    performancePanel.orientation = "column";
    performancePanel.alignChildren = ["fill", "top"];
    performancePanel.margins = 8;
    performancePanel.spacing = 5;

    var modeRow = performancePanel.add("group");
    modeRow.orientation = "row";
    modeRow.alignChildren = ["left", "center"];
    var modeLabel = modeRow.add("statictext", undefined, "Режим вычислений");
    modeLabel.preferredSize = [230, 20];
    var dlMode = modeRow.add("dropdownlist", undefined);
    dlMode.preferredSize = [180, 24];
    gfpPopulateValueDropdown(dlMode, [
        { label: "Авто", value: "auto" },
        { label: "CPU", value: "cpu" },
        { label: "GPU", value: "gpu" }
    ]);
    gfpRestoreValueDropdown(dlMode, current.compute_mode, "auto");

    var qualityRow = performancePanel.add("group");
    qualityRow.orientation = "row";
    qualityRow.alignChildren = ["left", "center"];
    var qualityLabel = qualityRow.add("statictext", undefined, "Скорость / мелкие лица");
    qualityLabel.preferredSize = [230, 20];
    var dlQuality = qualityRow.add("dropdownlist", undefined);
    dlQuality.preferredSize = [180, 24];
    gfpPopulateValueDropdown(dlQuality, [
        { label: "Быстро — 640", value: "fast" },
        { label: "Баланс — 800", value: "balanced" },
        { label: "Точно — 1024", value: "accurate" }
    ]);
    gfpRestoreValueDropdown(dlQuality, current.analysis_quality, "balanced");

    var threadsRow = performancePanel.add("group");
    threadsRow.orientation = "row";
    threadsRow.alignChildren = ["fill", "center"];
    var threadsLabel = threadsRow.add("statictext", undefined, "Потоки анализа файлов");
    threadsLabel.preferredSize = [230, 20];
    var slThreads = threadsRow.add("slider", undefined, Number(current.scan_threads), 1, 4);
    slThreads.preferredSize = [180, 20];
    var stThreads = threadsRow.add("statictext", undefined, String(current.scan_threads));
    stThreads.preferredSize = [36, 20];
    function updateThreadsLabel() {
        var v = Math.max(1, Math.min(4, Math.round(Number(slThreads.value))));
        slThreads.value = v;
        stThreads.text = String(v);
    }
    slThreads.onChanging = updateThreadsLabel;
    slThreads.onChange = updateThreadsLabel;
    updateThreadsLabel();

    var previewThreadsRow = performancePanel.add("group");
    previewThreadsRow.orientation = "row";
    previewThreadsRow.alignChildren = ["fill", "center"];
    var previewThreadsLabel = previewThreadsRow.add("statictext", undefined, "Потоки создания превью");
    previewThreadsLabel.preferredSize = [230, 20];
    var slPreviewThreads = previewThreadsRow.add("slider", undefined, Number(current.preview_threads), 1, 8);
    slPreviewThreads.preferredSize = [180, 20];
    var stPreviewThreads = previewThreadsRow.add("statictext", undefined, String(current.preview_threads));
    stPreviewThreads.preferredSize = [36, 20];
    function updatePreviewThreadsLabel() {
        var v = Math.max(1, Math.min(8, Math.round(Number(slPreviewThreads.value))));
        slPreviewThreads.value = v;
        stPreviewThreads.text = String(v);
    }
    slPreviewThreads.onChanging = updatePreviewThreadsLabel;
    slPreviewThreads.onChange = updatePreviewThreadsLabel;
    updatePreviewThreadsLabel();

    dlQuality.helpTip = "Быстрый режим ускоряет детекцию, но может пропускать очень маленькие лица.";
    slThreads.helpTip = "Число одновременно анализируемых кадров. Пакетные вызовы распознавателя выполняются по одному.";
    slPreviewThreads.helpTip = "Число потоков подготовки PNG из сохранённых миниатюр лиц, от 1 до 8.";

    if (liveEngine && liveEngine.provider) {
        var engineStatus = performancePanel.add("statictext", undefined,
            "Сейчас: " + String(liveEngine.provider) + ", detector " + String(liveEngine.det_size || "?") + " px");
        engineStatus.preferredSize = [470, 20];
    }

    var cachePanel = w.add("panel", undefined, "Поиск");
    cachePanel.orientation = "column";
    cachePanel.alignChildren = ["fill", "top"];
    cachePanel.margins = 8;
    cachePanel.spacing = 5;
    var chGroupBoundarySearch = cachePanel.add("checkbox", undefined, "Поиск границ группы");
    chGroupBoundarySearch.value = current.group_boundary_search === true;
    chGroupBoundarySearch.helpTip = "Включено: анализ начинается от открытого кадра и останавливается после уверенной смены состава группы. Выключено: все поддерживаемые файлы папки считаются одной группой.";
    chGroupBoundarySearch.helpTip += " Если в папке только одна группа, отключение немного ускоряет первичный анализ.";
    var thresholdRow = cachePanel.add("group");
    thresholdRow.orientation = "row";
    thresholdRow.alignChildren = ["fill", "center"];
    var thresholdText = thresholdRow.add("statictext", undefined, "Порог совпадения лица");
    thresholdText.preferredSize = [230, 20];
    var slThreshold = thresholdRow.add("slider", undefined, Math.round(Number(current.match_threshold) * 100), 10, 60);
    slThreshold.preferredSize = [180, 20];
    var stThreshold = thresholdRow.add("statictext", undefined, String(Math.round(Number(current.match_threshold) * 100)) + "%");
    stThreshold.preferredSize = [60, 20];
    function updateThresholdLabel() {
        var v = Math.round(Number(slThreshold.value));
        slThreshold.value = v;
        stThreshold.text = String(v) + "%";
    }
    slThreshold.onChanging = updateThresholdLabel;
    slThreshold.onChange = updateThresholdLabel;
    updateThresholdLabel();


    var edCacheTtl = addLabeledEdit(performancePanel, "Срок жизни кэша анализа, часов", String(current.cache_ttl_hours), 80);

    var insertPanel = w.add("panel", undefined, "Рекомендации");
    insertPanel.orientation = "column";
    insertPanel.alignChildren = ["fill", "top"];
    insertPanel.margins = 8;
    insertPanel.spacing = 5;
    var recommendationRow = insertPanel.add("group");
    recommendationRow.orientation = "row";
    recommendationRow.alignChildren = ["left", "center"];
    var recommendationLabel = recommendationRow.add("statictext", undefined, "Рекомендация дубля");
    recommendationLabel.preferredSize = [230, 20];
    var dlRecommendation = recommendationRow.add("dropdownlist", undefined);
    dlRecommendation.preferredSize = [220, 24];
    gfpPopulateValueDropdown(dlRecommendation, [
        { label: "Отключено", value: "off" },
        { label: "Публичная FBP", value: "public" },
        { label: "Моя обученная модель", value: "personal" },
        { label: "Публичная FBP + моя модель", value: "combined" }
    ]);
    gfpRestoreValueDropdown(dlRecommendation, current.recommendation_model, "public");
    dlRecommendation.helpTip = "«ЛУЧШИЙ» — рекомендованный дубль. Публичная FBP оценивает удачность портрета, личная модель — ваши накопленные предпочтения.";
    var recommendationStatusText = "Публичная FBP: нужен install.bat. Личная модель: положите personal_preference.onnx в папку personal_model рядом с Python-сервером.";
    if (liveRecommendationBackends) {
        var publicState = liveRecommendationBackends.public || {};
        var personalState = liveRecommendationBackends.personal || {};
        recommendationStatusText = "Публичная FBP: " + (publicState.loaded ? "загружена" : (publicState.installed ? "установлена; загрузится при первом поиске" : "не установлена")) +
            "; личная модель: " + (personalState.loaded ? "загружена" : (personalState.installed ? "установлена; загрузится при первом поиске" : "не найдена"));
    }
    dlRecommendation.helpTip += "\n" + recommendationStatusText;

    var chCollectStatistics = w.add("checkbox", undefined, "Собирать статистику для обучения");
    chCollectStatistics.value = current.collect_statistics === true;
    chCollectStatistics.helpTip = "После успешной вставки сохраняется базовая пара: выбранное лицо > текущее лицо. Рекомендации модели и остальные кандидаты не считаются проигравшими и не используются для дополнительных сравнений. Данные находятся в training_data рядом с Python-сервером.";

    var buttons = w.add("group");
    buttons.orientation = "row";
    buttons.alignment = ["center", "top"];
    var ok = buttons.add("button", undefined, "Сохранить", { name: "ok" });
    var cancel = buttons.add("button", undefined, "Отмена", { name: "cancel" });

    var resultConfig = null;
    ok.onClick = function () {
        var selectedComputeMode = gfpReadValueDropdown(dlMode, current.compute_mode || "auto");
        var selectedAnalysisQuality = gfpReadValueDropdown(dlQuality, current.analysis_quality || "balanced");
        resultConfig = gfpNormalizeConfig({
            server_host: edServerHost.text,
            server_port: Number(edPort.text),
            preview_size: current.preview_size,
            cache_ttl_hours: Number(edCacheTtl.text),
            match_threshold: Number(slThreshold.value) / 100.0,
            compute_mode: selectedComputeMode,
            scan_threads: Number(slThreads.value),
            preview_threads: Number(slPreviewThreads.value),
            analysis_quality: selectedAnalysisQuality,
            group_boundary_search: chGroupBoundarySearch.value === true,
            face_scale_match: current.face_scale_match === true,
            align_clothing: current.align_clothing === true,
            allow_rotation: current.allow_rotation === true,
            collect_statistics: chCollectStatistics.value === true,
            preview_sort: current.preview_sort,
            recommendation_model: gfpReadValueDropdown(dlRecommendation, current.recommendation_model || "public")
        });
        w.close(1);
    };
    cancel.onClick = function () {
        w.close(2);
    };

    w.center();
    var dialogResult = w.show();
    if (dialogResult != 1 || !resultConfig) {
        return false;
    }

    var serverResponse = null;
    var serverAvailable = liveAvailable === true;
    var configForServer = gfpNormalizeConfig(resultConfig);
    // These are Photoshop-side options. Never send shadow copies into the
    // Python server config: their values travel only with the operation that
    // uses them.
    try { delete configForServer.face_scale_match; delete configForServer.align_clothing; delete configForServer.allow_rotation; } catch (_) {}
    try { delete configForServer.collect_statistics; } catch (_) {}
    // get_settings already proved that the current server is reachable. Avoid
    // an immediate second ping on every Settings save. Only re-probe if the
    // server was unavailable when this dialog opened (it may have started later).
    if (!serverAvailable) {
        try {
            var test = gfpApiRequestTo(oldHost, oldPort, { command: "ping" }, 2000);
            serverAvailable = !!(test && test.type == "answer");
        } catch (testError) {
            serverAvailable = false;
        }
    }

    if (serverAvailable) {
        // Если пользователь не менял endpoint подключения, не подменяем bind
        // адрес удалённого Python-сервера его LAN-IP/именем из клиентского поля.
        // Это устраняет конфликт «0.0.0.0 на сервере ↔ LAN-IP у Photoshop».
        try {
            if (live && live.message && live.message.settings &&
                String(resultConfig.server_host) == String(localCurrent.server_host) &&
                Number(resultConfig.server_port) == Number(localCurrent.server_port)) {
                var liveBind = gfpNormalizeConfig(live.message.settings);
                configForServer.server_host = liveBind.server_host;
                configForServer.server_port = liveBind.server_port;
            }
        } catch (_) {
        }
        GFP_SETTINGS_APPLY_HOST = oldHost;
        GFP_SETTINGS_APPLY_PORT = oldPort;
        GFP_PENDING_SETTINGS_RESULT = null;
        GFP_PENDING_SETTINGS_ERROR = null;
        try {
            serverResponse = gfpApiRequestTo(oldHost, oldPort, { command: "set_settings", settings: configForServer }, 10000);
            if (serverResponse && serverResponse.type == "job" && serverResponse.message && serverResponse.message.job_id) {
                GFP_PENDING_SETTINGS_JOB_ID = String(serverResponse.message.job_id);
                GFP_PENDING_SETTINGS_CANCELLED = false;
                try {
                    app.doForcedProgress("Применение настроек Group Face Picker", "gfpPollSettingsJob();");
                } catch (progressError) {
                    if (gfpIsUserCancelError(progressError)) {
                        GFP_PENDING_SETTINGS_CANCELLED = true;
                        gfpCancelServerJob(GFP_PENDING_SETTINGS_JOB_ID, oldHost, oldPort);
                    } else {
                        throw progressError;
                    }
                }
                if (GFP_PENDING_SETTINGS_CANCELLED) {
                    return false;
                }
                if (GFP_PENDING_SETTINGS_ERROR) {
                    // Если сервер отклонил изменение (например, принудительный
                    // GPU недоступен), возвращаем локальный JSON к реально
                    // активным серверным значениям.
                    try {
                        var rollback = gfpApiRequestTo(oldHost, oldPort, { command: "get_settings" }, 3000);
                        if (rollback && rollback.type == "answer" && rollback.message && rollback.message.settings) {
                            var rollbackConfig = gfpNormalizeConfig(rollback.message.settings);
                            rollbackConfig.server_host = localCurrent.server_host;
                            rollbackConfig.server_port = localCurrent.server_port;
                            rollbackConfig.face_scale_match = localCurrent.face_scale_match === true;
                            rollbackConfig.align_clothing = localCurrent.align_clothing === true;
                            rollbackConfig.allow_rotation = localCurrent.allow_rotation === true;
                            // collect_statistics is a Photoshop-side option and is
                            // absent from server settings. Preserve it explicitly
                            // during rollback, just like face_scale_match.
                            rollbackConfig.collect_statistics = localCurrent.collect_statistics === true;
                            gfpSaveConfig(rollbackConfig);
                            gfpApplyConfig(rollbackConfig);
                        }
                    } catch (_) {
                    }
                    alert("Настройки не применены:\n\n" + GFP_PENDING_SETTINGS_ERROR, GFP_NAME, true);
                    return false;
                }
                serverResponse = { type: "answer", message: GFP_PENDING_SETTINGS_RESULT };
            } else if (serverResponse && serverResponse.type == "error") {
                alert("Настройки не применены:\n\n" + String(serverResponse.message || "Ошибка сервера."), GFP_NAME, true);
                return false;
            }
        } catch (applyError) {
            alert("Не удалось применить настройки на работающем сервере:\n\n" + gfpErrorText(applyError), GFP_NAME, true);
            return false;
        }

        // Не доверяем только факту завершения job: перечитываем настройки с
        // сервера и сохраняем именно то, что он реально принял.
        var authoritative = null;
        try {
            var verify = gfpApiRequestTo(oldHost, oldPort, { command: "get_settings" }, 3000);
            if (verify && verify.type == "answer" && verify.message && verify.message.settings) {
                authoritative = gfpNormalizeConfig(verify.message.settings);
            }
        } catch (verifyError) {
        }
        if (!authoritative && serverResponse && serverResponse.type == "answer" && serverResponse.message && serverResponse.message.settings) {
            authoritative = gfpNormalizeConfig(serverResponse.message.settings);
        }
        if (!authoritative) {
            alert("Сервер завершил применение настроек, но не удалось перечитать сохранённые значения.", GFP_NAME, true);
            return false;
        }
        if (!gfpSameConfigValues(configForServer, authoritative)) {
            alert("Сервер не подтвердил выбранные значения настроек. Ничего не будет скрыто: откройте настройки ещё раз — там будут показаны фактически сохранённые значения.", GFP_NAME, true);
            return false;
        }

        // Проверка live det_size выполняется сервером атомарно внутри
        // set_settings до того, как job получает статус done.

        var localAuthoritative = gfpNormalizeConfig(authoritative);
        localAuthoritative.server_host = resultConfig.server_host;
        localAuthoritative.server_port = resultConfig.server_port;
        localAuthoritative.face_scale_match = resultConfig.face_scale_match === true;
        localAuthoritative.align_clothing = resultConfig.align_clothing === true;
        localAuthoritative.allow_rotation = resultConfig.allow_rotation === true;
        localAuthoritative.collect_statistics = resultConfig.collect_statistics === true;
        gfpSaveConfig(localAuthoritative);
        var restartRequired = !!(serverResponse && serverResponse.type == "answer" && serverResponse.message && serverResponse.message.restart_required);
        if (restartRequired) {
            // Текущий процесс всё ещё слушает старый адрес. Не переключаем
            // соединение посреди сеанса, иначе release_query и последующие
            // запросы к нему перестанут работать. Новый адрес будет загружен
            // при следующем запуске JSX после перезапуска сервера.
            GFP_SETTINGS = localAuthoritative;
            GFP_API_HOST = oldHost;
            GFP_API_PORT_SEND = oldPort;
            alert("Настройки сохранены. Все параметры, которые можно изменить на работающем сервере, уже применены.\n\nНовый адрес сервера или порт будет использован после перезапуска run_server.bat.", GFP_NAME, true);
        } else {
            gfpApplyConfig(localAuthoritative);
        }
        return true;
    }

    // Сервер недоступен: локально сохраняем endpoint и клиентские настройки.
    // Производительность, кэш и качество анализа остаются серверными
    // настройками; не сохраняем их как «ожидающие» значения.
    var offlineConfig = gfpLoadConfig();
    offlineConfig.server_host = resultConfig.server_host;
    offlineConfig.server_port = resultConfig.server_port;
    offlineConfig.collect_statistics = resultConfig.collect_statistics === true;
    offlineConfig.align_clothing = resultConfig.align_clothing === true;
    offlineConfig.allow_rotation = resultConfig.allow_rotation === true;
    gfpSaveConfig(offlineConfig);
    gfpApplyConfig(offlineConfig);
    alert("Python-сервер сейчас недоступен. Сохранены адрес/порт подключения Photoshop и галочка сбора статистики.\n\nОстальные параметры не изменены: откройте настройки после восстановления соединения и сохраните их на работающем сервере.", GFP_NAME, true);
    return true;
}

function gfpSameConfigValues(a, b, includeClientOptions) {
    var left = gfpNormalizeConfig(a);
    var right = gfpNormalizeConfig(b);
    var keys = ["server_host", "server_port", "preview_size", "cache_ttl_hours", "match_threshold", "compute_mode", "scan_threads", "preview_threads", "analysis_quality", "group_boundary_search", "recommendation_model", "preview_sort"];
    if (includeClientOptions) keys = keys.concat(["face_scale_match", "align_clothing", "allow_rotation", "collect_statistics"]);
    for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        if (String(left[key]) != String(right[key])) {
            return false;
        }
    }
    return true;
}

function gfpPollSettingsJob() {
    var started = (new Date()).getTime();
    var consecutiveNetworkFailures = 0;
    for (;;) {
        if ((new Date()).getTime() - started > GFP_JOB_TIMEOUT) {
            GFP_PENDING_SETTINGS_ERROR = "Превышено время ожидания применения настроек.";
            gfpCancelServerJob(GFP_PENDING_SETTINGS_JOB_ID, GFP_SETTINGS_APPLY_HOST, GFP_SETTINGS_APPLY_PORT);
            return false;
        }
        var response = gfpApiRequestTo(GFP_SETTINGS_APPLY_HOST, GFP_SETTINGS_APPLY_PORT,
            { command: "job_status", job_id: GFP_PENDING_SETTINGS_JOB_ID }, 1500);
        if (!response) {
            consecutiveNetworkFailures++;
            if (consecutiveNetworkFailures >= 2) {
                GFP_PENDING_SETTINGS_ERROR = "Python-сервер дважды подряд не ответил при применении настроек.";
                gfpCancelServerJob(GFP_PENDING_SETTINGS_JOB_ID, GFP_SETTINGS_APPLY_HOST, GFP_SETTINGS_APPLY_PORT);
                return false;
            }
            app.changeProgressText("Временный сбой связи с сервером; повтор запроса настроек...");
            $.sleep(250);
            continue;
        }
        consecutiveNetworkFailures = 0;
        if (response.type == "error") {
            GFP_PENDING_SETTINGS_ERROR = String(response.message || "Ошибка применения настроек.");
            return false;
        }
        var status = response.message || {};
        if (status.status == "done") {
            // The server transaction has already committed. Esc at this exact
            // instant cannot truthfully undo it, so keep the authoritative
            // result and synchronize the client instead of reporting a false
            // cancellation. One poll still causes only one progress update.
            GFP_PENDING_SETTINGS_RESULT = status.result;
            gfpUpdateNativeProgress(1000, 1000, "Настройки применены.");
            return true;
        }
        if (status.status == "cancelled" || status.status == "cancelling") {
            GFP_PENDING_SETTINGS_CANCELLED = true;
            return false;
        }
        if (status.status == "error") {
            GFP_PENDING_SETTINGS_ERROR = String(status.error || "Ошибка применения настроек.");
            return false;
        }
        var progress = Math.max(0, Math.min(1, Number(status.progress) || 0));
        if (!gfpUpdateNativeProgress(Math.round(progress * 1000), 1000, String(status.text || "Применение настроек..."))) {
            GFP_PENDING_SETTINGS_CANCELLED = true;
            gfpCancelServerJob(GFP_PENDING_SETTINGS_JOB_ID, GFP_SETTINGS_APPLY_HOST, GFP_SETTINGS_APPLY_PORT);
            return false;
        }
        $.sleep(120);
    }
}

function gfpObjectToJSON(obj) {
    if (obj === null || obj === undefined) {
        return "null";
    }

    var objType = typeof obj;
    if (objType == "string") {
        return "\"" + gfpJsString(obj) + "\"";
    }
    if (objType == "number") {
        return isFinite(obj) ? String(obj) : "null";
    }
    if (objType == "boolean") {
        return obj ? "true" : "false";
    }
    if (obj instanceof Array) {
        var arr = [];
        for (var i = 0; i < obj.length; i++) {
            arr.push(gfpObjectToJSON(obj[i]));
        }
        return "[" + arr.join(",") + "]";
    }

    var result = [];
    for (var key in obj) {
        if (obj.hasOwnProperty(key)) {
            result.push("\"" + gfpJsString(key) + "\":" + gfpObjectToJSON(obj[key]));
        }
    }
    return "{" + result.join(",") + "}";
}

function gfpJsString(value) {
    var text = String(value);
    var result = "";
    for (var i = 0; i < text.length; i++) {
        var ch = text.charAt(i);
        var code = text.charCodeAt(i);
        if (ch == "\\") {
            result += "\\\\";
        } else if (ch == "\"") {
            result += "\\\"";
        } else if (ch == "\r") {
            result += "\\r";
        } else if (ch == "\n") {
            result += "\\n";
        } else if (ch == "\t") {
            result += "\\t";
        } else if (ch == "\f") {
            result += "\\f";
        } else if (code < 32 || code > 126) {
            var hex = code.toString(16);
            while (hex.length < 4) {
                hex = "0" + hex;
            }
            result += "\\u" + hex;
        } else {
            result += ch;
        }
    }
    return result;
}

function gfpErrorText(value) {
    if (value === null || value === undefined) {
        return "Неизвестная ошибка.";
    }
    if (value.message !== undefined) {
        return String(value.message) + (value.line ? "\n\nСтрока JSX: " + value.line : "");
    }
    return String(value);
}
