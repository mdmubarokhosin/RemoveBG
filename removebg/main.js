// /removebg — Free on-device Image Background Remover
// Everything below runs locally in the browser: the ISNet segmentation model
// (via @imgly/background-removal + onnxruntime-web, installed as npm packages)
// never touches a server. jszip and heic2any are imported from node_modules.

import { segmentForeground } from '@imgly/background-removal';
import JSZip from 'jszip';
import heic2any from 'heic2any';

        // ── IndexedDB for Local Cutout History ──────────────────────────────────────
        const DB_NAME = 'EraseHistoryDB';
        const DB_VERSION = 1;
        let db = null;

        const initDB = () => {
            return new Promise((resolve, reject) => {
                if (db) return resolve(db);
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = e => {
                    const database = e.target.result;
                    if (!database.objectStoreNames.contains('history')) {
                        database.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
                    }
                };
                req.onsuccess = e => { db = e.target.result; resolve(db); };
                req.onerror = () => reject(req.error);
            });
        };

        const saveToHistory = async (name, thumbUrl) => {
            try {
                await initDB();
                const res = await fetch(thumbUrl);
                const blob = await res.blob();
                const reader = new FileReader();
                reader.onloadend = () => {
                    if (!db) return;
                    const tx = db.transaction('history', 'readwrite');
                    tx.objectStore('history').add({ name, image: reader.result, date: Date.now() });
                };
                reader.readAsDataURL(blob);
            } catch (e) {
                console.warn('Could not save to local history', e);
            }
        };

        const loadHistory = async () => {
            await initDB();
            return new Promise((resolve) => {
                if (!db) return resolve([]);
                const tx = db.transaction('history', 'readonly');
                const req = tx.objectStore('history').getAll();
                req.onsuccess = () => resolve(req.result.sort((a,b) => b.date - a.date));
                req.onerror = () => resolve([]);
            });
        };

        window.clearAllHistory = async function() {
            if (!confirm('Clear all local saved history?')) return;
            await initDB();
            const tx = db.transaction('history', 'readwrite');
            tx.objectStore('history').clear();
            tx.oncomplete = () => renderHistoryModal();
        };

        async function renderHistoryModal() {
            const container = document.getElementById('historyContainer');
            if (!container) return;
            container.innerHTML = '<p style="color:var(--ink-muted);">Loading saved history...</p>';
            const hist = await loadHistory();
            if (!hist || hist.length === 0) {
                container.innerHTML = '<div style="padding: 2.5rem; text-align:center; background: var(--cream2); border-radius: 8px; border:1.5px dashed var(--border); color:var(--ink-muted); font-size:0.88rem;">No saved history found in this browser. Cutouts automatically appear here.</div>';
                return;
            }
            let html = '<div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; margin-top:0.75rem;">';
            hist.forEach(h => {
                const dateStr = new Date(h.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                html += `<div style="border:1.5px solid var(--border); border-radius:8px; overflow:hidden; background:var(--cream); display:flex; flex-direction:column;">
                    <div style="width:100%; height:110px; background-image: linear-gradient(45deg,var(--cream3) 25%,transparent 25%),linear-gradient(-45deg,var(--cream3) 25%,transparent 25%),linear-gradient(45deg,transparent 75%,var(--cream3) 75%),linear-gradient(-45deg,transparent 75%,var(--cream3) 75%); background-size: 10px 10px; background-position: 0 0,0 5px,5px -5px,-5px 0; background-color:var(--cream2); display:flex; align-items:center; justify-content:center;">
                        <img src="${h.image}" style="max-width:100%; max-height:100%; object-fit:contain;"/>
                    </div>
                    <div style="font-size:0.72rem; padding:6px 8px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600;">${escapeHtml(h.name)}</div>
                    <div style="display:flex; justify-content:space-between; align-items:center; padding:0 8px 6px; font-size:0.65rem; color:var(--ink-faint);">
                        <span>${dateStr}</span>
                        <a href="${h.image}" download="${escapeHtml(h.name)}" style="color:var(--ink); font-weight:600; text-decoration:none;">Download</a>
                    </div>
                </div>`;
            });
            html += '</div>';
            container.innerHTML = html;
        }

        // ── Modal Handlers ──────────────────────────────────────────────────────────
        window.openModal = function(id) { 
            const el = document.getElementById(id);
            if (el) el.classList.add('visible'); 
            if (id === 'historyModal') renderHistoryModal();
        };

        window.closeModal = function(id) { 
            const el = document.getElementById(id);
            if (el) el.classList.remove('visible'); 
        };

        window.onclick = function(e) { 
            if (e.target.classList.contains('modal-overlay')) {
                e.target.classList.remove('visible'); 
            }
        };



        // ── Device & Performance Helpers ────────────────────────────────────────────
        const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || 
            (navigator.maxTouchPoints > 1 && window.innerWidth <= 768);

        function getMaxDimension() {
            if (App.quality === 'draft') return isMobile ? 384 : 512;
            if (App.quality === 'fast') return isMobile ? 512 : 768;
            return 1024;
        }

        function resizeImageFile(file, maxDim) {
            return new Promise((resolve) => {
                const img = new Image();
                const url = URL.createObjectURL(file);
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const w = Math.round(img.width * scale);
                    const h = Math.round(img.height * scale);
                    const c = document.createElement('canvas');
                    c.width = w; c.height = h;
                    c.getContext('2d').drawImage(img, 0, 0, w, h);
                    c.toBlob(resolve, 'image/png');
                };
                img.src = url;
            });
        }

        // ── Quality: Alpha Matting & Halo Removal ───────────────────────────────────
        function refineMaskEdges(mask, w, h, feather = 0) {
            if (App.quality === 'draft') return mask;
            const refined = new Float32Array(mask.length);
            const tuning = document.getElementById('subjectTuning')?.value || 'auto';
            
            let low = 0.02, high = 0.98;
            if (tuning === 'person') {
                // Hair and fine strands
                low = 0.08; high = 0.92;
            } else if (tuning === 'product') {
                // Crisp product contours
                low = 0.25; high = 0.75;
            } else if (tuning === 'animal') {
                // Soft animal fur
                low = 0.04; high = 0.96;
            } else if (tuning === 'logo') {
                // Crisp vector & text boundaries
                low = 0.45; high = 0.55;
            }

            for (let i = 0; i < mask.length; i++) {
                const v = mask[i];
                if (v <= low) {
                    refined[i] = 0;
                } else if (v >= high) {
                    refined[i] = 1;
                } else {
                    const norm = (v - low) / (high - low);
                    refined[i] = norm * norm * (3 - 2 * norm); // Hermite smoothstep
                }
            }

            if (feather > 0) {
                return featherMask(refined, w, h, feather);
            }
            return refined;
        }

        function featherMask(mask, w, h, radius) {
            if (radius <= 0) return mask;
            const rad = Math.min(Math.round(radius), 5);
            const temp = new Float32Array(mask.length);
            const out = new Float32Array(mask.length);

            // Horizontal pass
            for (let y = 0; y < h; y++) {
                const yOff = y * w;
                for (let x = 0; x < w; x++) {
                    let sum = 0, count = 0;
                    for (let dx = -rad; dx <= rad; dx++) {
                        const nx = x + dx;
                        if (nx >= 0 && nx < w) {
                            sum += mask[yOff + nx];
                            count++;
                        }
                    }
                    temp[yOff + x] = sum / count;
                }
            }

            // Vertical pass
            for (let x = 0; x < w; x++) {
                for (let y = 0; y < h; y++) {
                    let sum = 0, count = 0;
                    for (let dy = -rad; dy <= rad; dy++) {
                        const ny = y + dy;
                        if (ny >= 0 && ny < h) {
                            sum += temp[ny * w + x];
                            count++;
                        }
                    }
                    out[y * w + x] = sum / count;
                }
            }
            return out;
        }

        function decontaminateEdges(data, width, height) {
            const w = width, h = height;
            const ref = new Uint8ClampedArray(data);
            const radius = 2;

            for (let y = 1; y < h - 1; y++) {
                const yOff = y * w;
                for (let x = 1; x < w - 1; x++) {
                    const idx = (yOff + x) * 4;
                    const a = data[idx + 3];
                    if (a > 5 && a < 240) {
                        let bestR = data[idx], bestG = data[idx + 1], bestB = data[idx + 2];
                        let found = false;

                        for (let dy = -radius; dy <= radius && !found; dy++) {
                            const ny = y + dy;
                            if (ny < 0 || ny >= h) continue;
                            const nyOff = ny * w;
                            for (let dx = -radius; dx <= radius; dx++) {
                                const nx = x + dx;
                                if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
                                const nIdx = (nyOff + nx) * 4;
                                if (ref[nIdx + 3] >= 245) {
                                    bestR = ref[nIdx];
                                    bestG = ref[nIdx + 1];
                                    bestB = ref[nIdx + 2];
                                    found = true;
                                    break;
                                }
                            }
                        }

                        if (found) {
                            const t = (1 - (a / 255)) * 0.75;
                            data[idx] = Math.round(data[idx] * (1 - t) + bestR * t);
                            data[idx + 1] = Math.round(data[idx + 1] * (1 - t) + bestG * t);
                            data[idx + 2] = Math.round(data[idx + 2] * (1 - t) + bestB * t);
                        }
                    }
                }
            }
        }

        function sampleMask(mask, maskW, maskH, fx, fy) {
            const x0 = Math.floor(fx), y0 = Math.floor(fy);
            const x1 = Math.min(x0 + 1, maskW - 1);
            const y1 = Math.min(y0 + 1, maskH - 1);
            const tx = fx - x0, ty = fy - y0;
            return (
                mask[y0 * maskW + x0] * (1 - tx) * (1 - ty) +
                mask[y0 * maskW + x1] * tx * (1 - ty) +
                mask[y1 * maskW + x0] * (1 - tx) * ty +
                mask[y1 * maskW + x1] * tx * ty
            );
        }

        async function applyMaskToImage(originalFile, floatMask, maskW, maskH, feather = 0) {
            return new Promise((resolve) => {
                const img = new Image();
                const url = URL.createObjectURL(originalFile);
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    const c = document.createElement('canvas');
                    c.width = img.width; c.height = img.height;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const id = ctx.getImageData(0, 0, img.width, img.height);
                    const d = id.data;
                    for (let y = 0; y < img.height; y++) {
                        for (let x = 0; x < img.width; x++) {
                            const fx = (x / img.width) * (maskW - 1);
                            const fy = (y / img.height) * (maskH - 1);
                            const v = sampleMask(floatMask, maskW, maskH, fx, fy);
                            d[(y * img.width + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, v)) * 255);
                        }
                    }
                    if (App.quality === 'ultra') decontaminateEdges(d, img.width, img.height);
                    ctx.putImageData(id, 0, 0);
                    c.toBlob(resolve, 'image/png');
                };
                img.src = url;
            });
        }

        async function applyMaskToImageFast(originalFile, floatMask, maskW, maskH) {
            return new Promise((resolve) => {
                const img = new Image();
                const url = URL.createObjectURL(originalFile);
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    // Render draft at smaller scale for speed
                    const maxDim = 600;
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const w = Math.round(img.width * scale);
                    const h = Math.round(img.height * scale);
                    const c = document.createElement('canvas');
                    c.width = w; c.height = h;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    const id = ctx.getImageData(0, 0, w, h);
                    const d = id.data;
                    for (let y = 0; y < h; y++) {
                        for (let x = 0; x < w; x++) {
                            const fx = (x / w) * (maskW - 1);
                            const fy = (y / h) * (maskH - 1);
                            const v = sampleMask(floatMask, maskW, maskH, fx, fy);
                            d[(y * w + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, v)) * 255);
                        }
                    }
                    ctx.putImageData(id, 0, 0);
                    c.toBlob(resolve, 'image/png');
                };
                img.src = url;
            });
        }

        async function exportWithBrushEdits(originalFile, floatMask, maskW, maskH, brushCanvas) {
            return new Promise((resolve) => {
                const img = new Image();
                const url = URL.createObjectURL(originalFile);
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    const c = document.createElement('canvas');
                    c.width = img.width; c.height = img.height;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const id = ctx.getImageData(0, 0, img.width, img.height);
                    const d = id.data;
                    const bd = brushCanvas.getContext('2d').getImageData(0, 0, brushCanvas.width, brushCanvas.height).data;
                    const bW = brushCanvas.width;
                    const bH = brushCanvas.height;
                    for (let y = 0; y < img.height; y++) {
                        for (let x = 0; x < img.width; x++) {
                            const fx = (x / img.width) * (maskW - 1);
                            const fy = (y / img.height) * (maskH - 1);
                            let alpha = sampleMask(floatMask, maskW, maskH, fx, fy);
                            const bx = Math.round((x / img.width) * (bW - 1));
                            const by = Math.round((y / img.height) * (bH - 1));
                            const bi = (by * bW + bx) * 4;
                            const bR = bd[bi], bG = bd[bi + 1], bA = bd[bi + 3] / 255;
                            if (bA > 0.01) {
                                if (bR > bG) { alpha = alpha * (1 - bA); }
                                else { alpha = alpha + (1 - alpha) * bA; }
                            }
                            d[(y * img.width + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
                        }
                    }
                    if (App.quality === 'ultra') decontaminateEdges(d, img.width, img.height);
                    ctx.putImageData(id, 0, 0);
                    c.toBlob(resolve, 'image/png');
                };
                img.src = url;
            });
        }

        function bakeBrushIntoMask(floatMask, maskW, maskH, brushCanvas) {
            const baked = new Float32Array(floatMask);
            const bd = brushCanvas.getContext('2d').getImageData(0, 0, brushCanvas.width, brushCanvas.height).data;
            const bW = brushCanvas.width;
            const bH = brushCanvas.height;
            for (let i = 0; i < maskW * maskH; i++) {
                const mx = i % maskW;
                const my = Math.floor(i / maskW);
                const bx = Math.round((mx / (maskW - 1)) * (bW - 1));
                const by = Math.round((my / (maskH - 1)) * (bH - 1));
                const bi = (by * bW + bx) * 4;
                const bR = bd[bi], bG = bd[bi + 1], bA = bd[bi + 3] / 255;
                if (bA > 0.01) {
                    if (bR > bG) { baked[i] = baked[i] * (1 - bA); }
                    else { baked[i] = baked[i] + (1 - baked[i]) * bA; }
                }
            }
            return baked;
        }

        function compositeEditorPreview(editorCanvas, brushCanvas, resultImg) {
            const ctx = editorCanvas.getContext('2d');
            ctx.clearRect(0, 0, editorCanvas.width, editorCanvas.height);
            const tileSize = 10;
            for (let y = 0; y < editorCanvas.height; y += tileSize) {
                for (let x = 0; x < editorCanvas.width; x += tileSize) {
                    ctx.fillStyle = ((x / tileSize + y / tileSize) % 2 === 0) ? '#e9e6e0' : '#ffffff';
                    ctx.fillRect(x, y, tileSize, tileSize);
                }
            }
            ctx.drawImage(resultImg, 0, 0, editorCanvas.width, editorCanvas.height);
            ctx.save();
            ctx.globalAlpha = 0.45;
            ctx.globalCompositeOperation = 'source-over';
            ctx.drawImage(brushCanvas, 0, 0);
            ctx.restore();
        }

        // ── ML Engine: local @imgly/background-removal (ISNet, on-device) ──────────
        const _cache = new Map(); // Asset caching for repeated requests
        // Share one in-flight job: ONNX sessions are not safe to run concurrently
        let _inferenceChain = Promise.resolve();

        // ISNet fp16 model. First run downloads the weights once; afterwards the
        // browser Cache Storage serves them offline. No server, no API key.
        const MODEL = 'isnet_fp16';

        function fmtMB(n) {
            return (n / (1024 * 1024)).toFixed(1) + ' MB';
        }

        function imglyProgress(onProgress) {
            return (key, current, total) => {
                if (key.startsWith('fetch')) {
                    const pct = total > 0 ? 5 + (current / total) * 45 : 15;
                    const size = total > 0 ? `${fmtMB(current)} / ${fmtMB(total)}` : fmtMB(current);
                    onProgress(`Downloading AI model... ${size}`, Math.round(pct));
                } else if (key === 'compute:decode') {
                    onProgress('Preparing image...', 55);
                } else if (key === 'compute:inference') {
                    onProgress('Running AI segmentation...', Math.round(60 + (current / 4) * 18));
                } else if (key === 'compute:mask') {
                    onProgress('Extracting mask...', 80);
                } else if (key === 'compute:encode') {
                    onProgress('Encoding mask...', 82);
                }
            };
        }

        // segmentForeground() returns the mask rendered as white RGBA (alpha =
        // per-pixel mask probability). Decode it into a raw float mask.
        function decodeMaskBlob(maskBlob) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                const url = URL.createObjectURL(maskBlob);
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    const c = document.createElement('canvas');
                    c.width = img.naturalWidth;
                    c.height = img.naturalHeight;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    resolve({
                        data: ctx.getImageData(0, 0, c.width, c.height).data,
                        width: c.width,
                        height: c.height
                    });
                };
                img.onerror = () => {
                    URL.revokeObjectURL(url);
                    reject(new Error('Failed to decode segmentation mask'));
                };
                img.src = url;
            });
        }

        async function generateMask(imageBlob, onProgress, cacheKey = null) {
            if (cacheKey && _cache.has(cacheKey)) {
                onProgress('Loaded from instant cache', 80);
                return _cache.get(cacheKey);
            }

            onProgress('Loading AI model (first run downloads it once)...', 5);

            const maskConfig = {
                model: MODEL,
                device: 'cpu',
                output: { format: 'image/png', quality: 1 },
                progress: imglyProgress(onProgress)
            };

            const run = _inferenceChain.then(() => segmentForeground(imageBlob, maskConfig));
            _inferenceChain = run.catch(() => {});
            const maskBlob = await run;

            onProgress('Refining alpha matting...', 84);
            const maskData = await decodeMaskBlob(maskBlob);

            const mW = maskData.width;
            const mH = maskData.height;
            const rawFloatMask = new Float32Array(mW * mH);
            for (let i = 0; i < mW * mH; i++) rawFloatMask[i] = maskData.data[i * 4 + 3] / 255;

            const refined = refineMaskEdges(rawFloatMask, mW, mH);
            const out = { rawMask: rawFloatMask, mask: refined, maskW: mW, maskH: mH };
            if (cacheKey) _cache.set(cacheKey, out);
            return out;
        }

        function formatBytes(b) {
            if (!b || isNaN(b)) return '0 B';
            if (b < 1024) return b + ' B';
            if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
            return (b / (1024 * 1024)).toFixed(1) + ' MB';
        }

        function setStatus(msg, type = 'loading') {
            const bar = document.getElementById('statusBar');
            bar.className = 'status-bar visible' + (type !== 'loading' ? ' ' + type : '');
            document.getElementById('spinner').style.display = type === 'loading' ? 'block' : 'none';
            const dot = document.getElementById('statusDot');
            dot.style.display = type !== 'loading' ? 'block' : 'none';
            if (type !== 'loading') dot.className = 'status-dot ' + (type === 'success' ? 'ok' : 'err');
            document.getElementById('progressTrack').style.display = type === 'loading' ? 'flex' : 'none';
            document.getElementById('statusText').textContent = msg;
        }

        function setProgress(pct) {
            document.getElementById('progressFill').style.width = Math.min(100, Math.round(pct)) + '%';
        }

        function escapeHtml(str) {
            return (str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
        }

        function resetUI() {
            document.getElementById('fileInput').value = '';
            document.getElementById('folderInput').value = ''; 
            document.getElementById('previewPanel').className = 'preview-panel';
            document.getElementById('actions').className = 'actions';
            document.getElementById('studioPanel').classList.remove('visible'); 
            document.getElementById('statusBar').className = 'status-bar';
            document.getElementById('activePhotoBar').className = 'active-photo-bar';
            document.getElementById('batchBar').className = 'batch-bar';
            document.getElementById('batchGalleryWrap').className = 'batch-gallery-wrap';
            document.getElementById('batchGallery').innerHTML = '';
            document.getElementById('dropZone').classList.remove('compact');
            document.getElementById('dropTitle').textContent = 'Drop images here';
            document.getElementById('dropSubtitle').textContent = 'or click to browse · paste from clipboard · multiple files and folders supported';
            document.getElementById('origImg').src = '';
            document.getElementById('resultImg').src = '';
            hideEditor();
        }

        let _editorResultImg = null;

        function showEditor(resultBlob) {
            const panel = document.getElementById('editorPanel');
            panel.style.display = 'block';
            const editorCanvas = document.getElementById('editorCanvas');
            const brushCanvas = document.getElementById('brushCanvas');
            _editorResultImg = new Image();
            _editorResultImg.onload = () => {
                const maxW = Math.min(isMobile ? 380 : 700, _editorResultImg.width);
                const scale = maxW / _editorResultImg.width;
                const cW = Math.round(_editorResultImg.width * scale);
                const cH = Math.round(_editorResultImg.height * scale);
                editorCanvas.width = cW; editorCanvas.height = cH;
                brushCanvas.width = cW; brushCanvas.height = cH;
                brushCanvas.style.marginLeft = `-${cW/2}px`;
                brushCanvas.getContext('2d').clearRect(0, 0, cW, cH);
                _panZoom.scale = 1; _panZoom.panX = 0; _panZoom.panY = 0; applyPanZoom();
                drawEditorPreview();
                panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            };
            _editorResultImg.src = URL.createObjectURL(resultBlob);
            updateHistoryButtons();
        }

        function hideEditor() {
            const panel = document.getElementById('editorPanel');
            if (panel) panel.style.display = 'none';
        }

        function drawEditorPreview() {
            if (!_editorResultImg) return;
            compositeEditorPreview(document.getElementById('editorCanvas'), document.getElementById('brushCanvas'), _editorResultImg);
        }

        function updateEditorResult(newBlob) {
            if (!_editorResultImg) return;
            _editorResultImg.onload = drawEditorPreview;
            _editorResultImg.src = URL.createObjectURL(newBlob);
            updateHistoryButtons();
        }

        // ── Brush & Pan/Zoom Controls ───────────────────────────────────────────────
        const Brush = { mode: 'erase', size: 28, hardness: 0.5, painting: false, lastX: null, lastY: null };
        let _onStroke = null, _brushCanvas = null, _editorCanvas = null, _cursorEl = null;
        let _panZoom = { scale: 1, panX: 0, panY: 0, isPanning: false, startX: 0, startY: 0 }; 

        function initBrush(onStroke) {
            _onStroke = onStroke;
            _brushCanvas = document.getElementById('brushCanvas');
            _editorCanvas = document.getElementById('editorCanvas');
            _cursorEl = document.getElementById('brushCursor');

            const sizeSlider = document.getElementById('brushSize');
            const sizeVal = document.getElementById('brushSizeVal');
            sizeSlider.addEventListener('input', () => { 
                Brush.size = parseInt(sizeSlider.value); 
                sizeVal.textContent = Brush.size + 'px'; 
                updateCursorSize(); 
            });

            const hardSlider = document.getElementById('brushHardness');
            const hardVal = document.getElementById('brushHardnessVal');
            if (hardSlider) {
                hardSlider.addEventListener('input', () => { 
                    Brush.hardness = parseInt(hardSlider.value) / 100; 
                    hardVal.textContent = hardSlider.value + '%'; 
                });
            }

            document.getElementById('eraseBtn').addEventListener('click', () => setBrushMode('erase'));
            document.getElementById('restoreBtn').addEventListener('click', () => setBrushMode('restore'));
            document.getElementById('clearBrushBtn').addEventListener('click', () => {
                _brushCanvas.getContext('2d').clearRect(0, 0, _brushCanvas.width, _brushCanvas.height);
                _onStroke();
            });

            document.getElementById('resetCutoutBtn').addEventListener('click', resetToBaselineCutout);

            // Zoom Presets
            document.getElementById('zoom50Btn').addEventListener('click', () => setEditorZoom(0.5));
            document.getElementById('zoom100Btn').addEventListener('click', () => setEditorZoom(1.0));
            document.getElementById('zoom200Btn').addEventListener('click', () => setEditorZoom(2.0));
            document.getElementById('zoomFitBtn').addEventListener('click', () => {
                _panZoom.scale = 1; _panZoom.panX = 0; _panZoom.panY = 0; applyPanZoom();
            });

            // Undo / Redo Shortcuts & Spacebar Panning
            document.addEventListener('keydown', (e) => {
                if (e.code === 'Space' && !e.repeat && document.getElementById('editorPanel').style.display !== 'none') {
                    _panZoom.isPanning = true; 
                    _brushCanvas.style.cursor = 'grab';
                }
                if (e.ctrlKey || e.metaKey) {
                    if (e.key === 'z') { e.preventDefault(); undoEdit(); }
                    if (e.key === 'y') { e.preventDefault(); redoEdit(); }
                }
            });

            document.addEventListener('keyup', (e) => {
                if (e.code === 'Space') { 
                    _panZoom.isPanning = false; 
                    _brushCanvas.style.cursor = 'none'; 
                }
            });

            // Scrollwheel Zoom
            const editorWrap = document.getElementById('editorCanvasWrap');
            editorWrap.addEventListener('wheel', (e) => {
                if (!_editorResultImg || document.getElementById('editorPanel').style.display === 'none') return;
                e.preventDefault();
                const delta = e.deltaY * -0.002;
                _panZoom.scale = Math.min(Math.max(0.4, _panZoom.scale + delta), 4.0);
                applyPanZoom();
            }, { passive: false });

            _brushCanvas.addEventListener('mousedown', onDown);
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            _brushCanvas.addEventListener('mouseleave', () => { if (_cursorEl) _cursorEl.style.display = 'none'; });
            _brushCanvas.addEventListener('mouseenter', () => { if (_cursorEl && !_panZoom.isPanning) _cursorEl.style.display = 'block'; });
            _brushCanvas.addEventListener('touchstart', onTouchStart, { passive: false });
            _brushCanvas.addEventListener('touchmove', onTouchMove, { passive: false });
            _brushCanvas.addEventListener('touchend', () => { Brush.painting = false; Brush.lastX = null; _panZoom.isPanning = false; });

            setBrushMode('erase');
        }

        function setEditorZoom(val) {
            _panZoom.scale = val;
            applyPanZoom();
        }

        function applyPanZoom() {
            _editorCanvas.style.transform = `translate(${_panZoom.panX}px, ${_panZoom.panY}px) scale(${_panZoom.scale})`;
            _brushCanvas.style.transform = `translate(${_panZoom.panX}px, ${_panZoom.panY}px) scale(${_panZoom.scale})`;
        }

        function setBrushMode(mode) {
            Brush.mode = mode;
            document.getElementById('eraseBtn').classList.toggle('active', mode === 'erase');
            document.getElementById('restoreBtn').classList.toggle('active', mode === 'restore');
            if (_cursorEl) _cursorEl.className = 'brush-cursor ' + mode;
        }

        function getPos(e, canvas) {
            const r = canvas.getBoundingClientRect();
            return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
        }

        function getTouchPos(e, canvas) {
            const r = canvas.getBoundingClientRect();
            const t = e.touches[0];
            return { x: (t.clientX - r.left) * (canvas.width / r.width), y: (t.clientY - r.top) * (canvas.height / r.height) };
        }

        function onDown(e) { 
            if (_panZoom.isPanning) { _panZoom.startX = e.clientX; _panZoom.startY = e.clientY; return; }
            if (e.target !== _brushCanvas) return;
            Brush.painting = true; const { x, y } = getPos(e, _brushCanvas); Brush.lastX = x; Brush.lastY = y; paintDab(x, y); _onStroke(); 
        }

        function onMove(e) {
            if (_panZoom.isPanning && e.buttons === 1) {
                _panZoom.panX += e.clientX - _panZoom.startX;
                _panZoom.panY += e.clientY - _panZoom.startY;
                _panZoom.startX = e.clientX; _panZoom.startY = e.clientY;
                applyPanZoom();
                return;
            }
            if (_cursorEl && !_panZoom.isPanning && e.target === _brushCanvas) {
                _cursorEl.style.display = 'block';
                const r = _brushCanvas.getBoundingClientRect();
                const displaySize = Brush.size * (r.width / _brushCanvas.width);
                _cursorEl.style.width = displaySize + 'px';
                _cursorEl.style.height = displaySize + 'px';
                _cursorEl.style.left = (e.clientX - displaySize / 2) + 'px';
                _cursorEl.style.top = (e.clientY - displaySize / 2) + 'px';
            } else if (e.target !== _brushCanvas && _cursorEl) {
                _cursorEl.style.display = 'none';
            }

            if (!Brush.painting) return;
            const { x, y } = getPos(e, _brushCanvas);
            paintLine(Brush.lastX, Brush.lastY, x, y);
            Brush.lastX = x; Brush.lastY = y;
            _onStroke();
        }

        function onUp() { Brush.painting = false; Brush.lastX = null; }
        
        function onTouchStart(e) { 
            if (e.touches.length > 1) return;
            e.preventDefault(); 
            Brush.painting = true; const { x, y } = getTouchPos(e, _brushCanvas); Brush.lastX = x; Brush.lastY = y; paintDab(x, y); _onStroke(); 
        }

        function onTouchMove(e) { 
            if (e.touches.length > 1) return;
            e.preventDefault(); 
            if (!Brush.painting) return; const { x, y } = getTouchPos(e, _brushCanvas); paintLine(Brush.lastX, Brush.lastY, x, y); Brush.lastX = x; Brush.lastY = y; _onStroke(); 
        }
        
        function updateCursorSize() { 
            if (!_cursorEl || !_brushCanvas) return; 
            const r = _brushCanvas.getBoundingClientRect(); 
            const displaySize = Brush.size * (r.width / _brushCanvas.width); 
            _cursorEl.style.width = displaySize + 'px'; 
            _cursorEl.style.height = displaySize + 'px'; 
        }

        function paintLine(x0, y0, x1, y1) { 
            if (x0 === null) { paintDab(x1, y1); return; } 
            const dist = Math.hypot(x1 - x0, y1 - y0); 
            const steps = Math.max(1, Math.ceil(dist / (Brush.size * 0.15))); 
            for (let i = 0; i <= steps; i++) { 
                const t = i / steps; 
                paintDab(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); 
            } 
        }

        function paintDab(x, y) {
            const ctx = _brushCanvas.getContext('2d');
            const r = Brush.size / 2;
            const centerAlpha = 0.14 + Brush.hardness * 0.22;
            const midpoint = 0.3 + Brush.hardness * 0.5;
            const edgeAlpha = Brush.hardness > 0.8 ? centerAlpha * 0.6 : 0;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
            if (Brush.mode === 'erase') {
                grad.addColorStop(0, `rgba(220,50,30,${centerAlpha})`);
                grad.addColorStop(midpoint, `rgba(220,50,30,${centerAlpha * 0.5})`);
                grad.addColorStop(1, `rgba(220,50,30,${edgeAlpha})`);
            } else {
                grad.addColorStop(0, `rgba(40,200,100,${centerAlpha})`);
                grad.addColorStop(midpoint, `rgba(40,200,100,${centerAlpha * 0.5})`);
                grad.addColorStop(1, `rgba(40,200,100,${edgeAlpha})`);
            }
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }

        function getBrushCanvas() { return _brushCanvas; }

        let _previewTimer = null;
        function onBrushStroke() {
            drawEditorPreview();
            clearTimeout(_previewTimer);
            _previewTimer = setTimeout(async () => {
                const item = App.items.find(i => i.id === App.activeId);
                if (!item || !item.file || !item.currentMask) return;
                const brushCanvas = getBrushCanvas();
                const blob = await exportWithBrushEdits(item.file, item.currentMask, item.maskW, item.maskH, brushCanvas);
                item.resultBlob = blob;
                if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
                item.resultUrl = URL.createObjectURL(blob);
                item.thumbUrl = item.resultUrl;

                document.getElementById('resultImg').src = item.resultUrl;
                document.getElementById('resultSize').textContent = formatBytes(blob.size);
                updateExportPreview();
                updateEditorResult(blob);
                renderBatchUI();
            }, 350);
        }

        // ── Batch Application State ─────────────────────────────────────────────────
        const App = {
            items: [],
            activeId: null,
            quality: 'ultra',
            activeWorkers: 0
        };
        let _nextItemId = 1;

        function createItem(file) {
            const id = 'item_' + (_nextItemId++) + '_' + Date.now().toString(36);
            const rawName = file.name || 'image';
            const baseName = rawName.replace(/\.[^.]+$/, '') || 'image';
            const origUrl = URL.createObjectURL(file);
            return {
                id,
                file,
                name: rawName,
                outputName: `${baseName}-no-bg.png`,
                origUrl,
                thumbUrl: origUrl,
                status: 'pending',
                progress: 0,
                statusText: 'Queued',
                resultBlob: null,
                resultUrl: null,
                currentMask: null,
                originalMask: null,
                history: [],
                historyIdx: -1,
                maskW: 0,
                maskH: 0,
                errorMsg: null,
                customBgBlob: null
            };
        }

        // ── HEIC Image Conversion Handler ───────────────────────────────────────────
        async function convertHeicIfNeeded(file) {
            const isHeic = /\.(heic|heif)$/i.test(file.name) || (file.type && /heic|heif/i.test(file.type));
            if (!isHeic) return file;
            try {
                setStatus(`Converting HEIC photo: ${file.name}...`, 'loading');
                const res = await heic2any({ blob: file, toType: "image/png", quality: 1.0 });
                const blob = Array.isArray(res) ? res[0] : res;
                const newName = file.name.replace(/\.(heic|heif)$/i, '.png');
                return new File([blob], newName, { type: "image/png" });
            } catch (err) {
                console.error('HEIC decoding failed for', file.name, err);
                throw new Error(`Failed to convert HEIC: ${err.message || err}`);
            }
        }

        async function addFiles(files) {
            const fileList = Array.from(files);
            const valid = fileList.filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(f.name));
            if (!valid.length) {
                setStatus('Please select valid image files (PNG, JPEG, WebP, GIF, HEIC).', 'error');
                return;
            }

            setStatus(`Importing ${valid.length} image${valid.length > 1 ? 's' : ''}...`, 'loading');
            const preparedFiles = [];
            for (const f of valid) {
                try {
                    const converted = await convertHeicIfNeeded(f);
                    preparedFiles.push(converted);
                } catch (e) {
                    console.error(e);
                    setStatus(`Could not decode ${f.name}. Skipped.`, 'error');
                }
            }

            if (!preparedFiles.length) return;

            const newItems = preparedFiles.map(createItem);
            App.items.push(...newItems);

            if (!App.activeId || !App.items.some(i => i.id === App.activeId)) {
                App.activeId = newItems[0].id;
            }

            renderBatchUI();
            updateActiveInspector();
            processQueue();
        }

        function removeItem(id) {
            const idx = App.items.findIndex(i => i.id === id);
            if (idx === -1) return;
            const item = App.items[idx];
            if (item.origUrl) URL.revokeObjectURL(item.origUrl);
            if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
            App.items.splice(idx, 1);

            if (App.activeId === id) {
                if (App.items.length > 0) {
                    const nextIdx = Math.min(idx, App.items.length - 1);
                    App.activeId = App.items[nextIdx].id;
                } else {
                    App.activeId = null;
                    resetUI();
                    return;
                }
            }

            renderBatchUI();
            updateActiveInspector();
            processQueue();
        }

        function clearAll() {
            App.items.forEach(item => {
                if (item.origUrl) URL.revokeObjectURL(item.origUrl);
                if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
            });
            App.items = [];
            App.activeId = null;
            App.activeWorkers = 0;
            resetUI();
        }

        // ── Parallel Batch Queue Processing ─────────────────────────────────────────
        async function processQueue() {
            const concurrency = parseInt(document.getElementById('concurrencyLimit')?.value || '2', 10);
            
            while (App.activeWorkers < concurrency) {
                const nextItem = App.items.find(i => i.status === 'pending');
                if (!nextItem) break;
                
                App.activeWorkers++;
                (async (item) => {
                    try {
                        await processItem(item);
                    } finally {
                        App.activeWorkers--;
                        processQueue();
                    }
                })(nextItem);
            }

            const doneCount = App.items.filter(i => i.status === 'done').length;
            const total = App.items.length;
            if (total > 0 && doneCount === total && App.activeWorkers === 0) {
                setStatus(`All ${total} photos processed!`, 'success');
            }
            renderBatchUI();
        }

        async function processItem(item) {
            item.status = 'processing';
            item.progress = 5;
            item.statusText = 'Preparing...';
            renderBatchUI();

            const idx = App.items.indexOf(item) + 1;
            const total = App.items.length;
            if (App.activeId === item.id) {
                setStatus(`[${idx}/${total}] Preparing ${item.name}...`, 'loading');
                setProgress(5);
            }

            try {

                const maxDim = getMaxDimension();
                const resized = await resizeImageFile(item.file, maxDim);
                const tuning = document.getElementById('subjectTuning')?.value || 'auto';
                const cacheKey = `${item.file.name}_${item.file.size}_${item.file.lastModified}_${App.quality}_${tuning}`;

                const { rawMask, mask, maskW, maskH } = await generateMask(resized, (msg, pct) => {
                    item.progress = pct;
                    item.statusText = msg;
                    renderItemProgress(item);
                    if (App.activeId === item.id) {
                        setStatus(`[${idx}/${total}] ${msg}`, 'loading');
                        setProgress(pct);
                    }
                }, cacheKey);

                if (!App.items.some(i => i.id === item.id)) return;

                // Progressive Rendering: Display fast draft cutout immediately
                item.currentMask = mask;
                item.originalMask = new Float32Array(mask);
                item.maskW = maskW;
                item.maskH = maskH;
                item.history = [new Float32Array(mask)];
                item.historyIdx = 0;

                const draftBlob = await applyMaskToImageFast(item.file, rawMask, maskW, maskH);
                if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
                item.resultBlob = draftBlob;
                item.resultUrl = URL.createObjectURL(draftBlob);
                item.thumbUrl = item.resultUrl;
                item.progress = 85;
                item.statusText = 'Refining alpha edges...';
                renderItemProgress(item);
                if (App.activeId === item.id) {
                    document.getElementById('resultImg').src = item.resultUrl;
                    document.getElementById('resultSize').textContent = 'Refining edges...';
                    setProgress(85);
                }

                // Final pixel-perfect alpha matting with halo de-fringing
                const feather = parseInt(document.getElementById('edgeFeatherSlider')?.value || '0', 10);
                const finalBlob = await applyMaskToImage(item.file, mask, maskW, maskH, feather);

                if (!App.items.some(i => i.id === item.id)) return;

                if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
                item.resultBlob = finalBlob;
                item.resultUrl = URL.createObjectURL(finalBlob);
                item.thumbUrl = item.resultUrl;
                item.status = 'done';
                item.progress = 100;
                item.statusText = 'Done';

                // Save to local IndexedDB
                saveToHistory(item.name, item.thumbUrl);

                if (App.activeId === item.id) {
                    setStatus(`Done (${formatBytes(finalBlob.size)})`, 'success');
                    setProgress(100);
                    updateActiveInspector();
                }
            } catch (err) {
                console.error('Error processing item', err);
                item.status = 'error';
                item.errorMsg = err.message || 'Processing failed';
                item.statusText = 'Error';
                if (App.activeId === item.id) {
                    setStatus(`Error on ${item.name}: ${err.message}`, 'error');
                }
            }

            renderBatchUI();
        }

        function renderBatchUI() {
            const total = App.items.length;
            const batchBar = document.getElementById('batchBar');
            const batchGalleryWrap = document.getElementById('batchGalleryWrap');
            const dropZone = document.getElementById('dropZone');
            const dropTitle = document.getElementById('dropTitle');
            const dropSubtitle = document.getElementById('dropSubtitle');

            if (total === 0) {
                batchBar.className = 'batch-bar';
                batchGalleryWrap.className = 'batch-gallery-wrap';
                dropZone.classList.remove('compact');
                dropTitle.textContent = 'Drop images here';
                dropSubtitle.textContent = 'or click to browse · paste from clipboard · multiple files and folders supported';
                document.getElementById('statusBar').className = 'status-bar';
                return;
            }

            batchBar.className = 'batch-bar visible';
            batchGalleryWrap.className = 'batch-gallery-wrap visible';
            dropZone.classList.add('compact');
            dropTitle.textContent = 'Add more photos';
            dropSubtitle.textContent = 'Drop images or click to add to current batch';

            const doneCount = App.items.filter(i => i.status === 'done').length;
            const procCount = App.items.filter(i => i.status === 'processing').length;
            const errCount = App.items.filter(i => i.status === 'error').length;
            const pendingCount = App.items.filter(i => i.status === 'pending').length;

            document.getElementById('batchCounter').textContent = `${total} photo${total === 1 ? '' : 's'}`;

            let summaryText = '';
            if (doneCount === total) {
                summaryText = 'All completed';
            } else if (procCount > 0) {
                summaryText = `${doneCount} of ${total} done (${procCount} in progress)`;
            } else if (pendingCount > 0) {
                summaryText = `${doneCount} of ${total} done (${pendingCount} queued)`;
            } else {
                summaryText = `${doneCount} done` + (errCount > 0 ? `, ${errCount} failed` : '');
            }
            document.getElementById('batchSummaryText').textContent = summaryText;
            document.getElementById('batchQueueState').textContent = `${doneCount} / ${total} done`;

            const dlAllBtn = document.getElementById('downloadAllBtn');
            dlAllBtn.disabled = doneCount === 0;
            dlAllBtn.style.opacity = doneCount === 0 ? '0.5' : '1';
            dlAllBtn.style.cursor = doneCount === 0 ? 'not-allowed' : 'pointer';

            const gallery = document.getElementById('batchGallery');
            gallery.innerHTML = '';

            App.items.forEach(item => {
                const card = document.createElement('div');
                card.className = 'batch-card' + (item.id === App.activeId ? ' active' : '');
                card.setAttribute('data-id', item.id);

                let badgeHtml = '';
                if (item.status === 'pending') {
                    badgeHtml = `<span class="batch-card-badge pending">Queued</span>`;
                } else if (item.status === 'processing') {
                    badgeHtml = `<span class="batch-card-badge processing"><span class="mini-spinner"></span> ${Math.round(item.progress)}%</span>`;
                } else if (item.status === 'done') {
                    badgeHtml = `<span class="batch-card-badge done">Done</span>`;
                } else if (item.status === 'error') {
                    badgeHtml = `<span class="batch-card-badge error">Failed</span>`;
                }

                const isCheckerboard = item.status === 'done';
                card.innerHTML = `
                    <button class="batch-card-remove" title="Remove photo" aria-label="Remove photo">×</button>
                    <div class="batch-card-thumb ${isCheckerboard ? 'checkerboard' : ''}">
                        <img src="${item.thumbUrl}" alt="${escapeHtml(item.name)}">
                        ${badgeHtml}
                        ${item.status === 'processing' ? `<div class="batch-card-progress"><div class="batch-card-progress-fill" style="width:${Math.round(item.progress)}%"></div></div>` : ''}
                    </div>
                    <div class="batch-card-meta">
                        <div class="batch-card-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
                        <div class="batch-card-size">${formatBytes(item.file.size)}</div>
                    </div>
                `;

                card.addEventListener('click', (e) => {
                    if (e.target.closest('.batch-card-remove')) return;
                    setActiveItem(item.id);
                });

                const rmBtn = card.querySelector('.batch-card-remove');
                rmBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    removeItem(item.id);
                });

                gallery.appendChild(card);
            });

            const addTile = document.createElement('div');
            addTile.className = 'batch-card-add';
            addTile.id = 'batchAddTile';
            addTile.title = 'Add more photos';
            addTile.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                <span>Add photo</span>
            `;
            addTile.addEventListener('click', () => {
                document.getElementById('fileInput').click();
            });
            gallery.appendChild(addTile);
        }

        function renderItemProgress(item) {
            const card = document.querySelector(`.batch-card[data-id="${item.id}"]`);
            if (!card) return;
            const badge = card.querySelector('.batch-card-badge');
            if (badge) {
                badge.className = 'batch-card-badge ' + item.status;
                badge.innerHTML = `<span class="mini-spinner"></span> ${Math.round(item.progress)}%`;
            }
            const fill = card.querySelector('.batch-card-progress-fill');
            if (fill) fill.style.width = Math.round(item.progress) + '%';
        }

        function setActiveItem(id) {
            if (App.activeId === id) return;
            App.activeId = id;
            renderBatchUI();
            updateActiveInspector();
        }

        function updateActiveInspector() {
            const item = App.items.find(i => i.id === App.activeId);
            const prevPanel = document.getElementById('previewPanel');
            const actions = document.getElementById('actions');
            const activePhotoBar = document.getElementById('activePhotoBar');
            const studioPanel = document.getElementById('studioPanel');

            if (!item) {
                prevPanel.className = 'preview-panel';
                actions.className = 'actions';
                activePhotoBar.className = 'active-photo-bar';
                studioPanel.classList.remove('visible'); 
                hideEditor();
                return;
            }

            activePhotoBar.className = 'active-photo-bar visible';
            document.getElementById('activePhotoName').textContent = item.name;
            const itemIdx = App.items.indexOf(item) + 1;
            document.getElementById('activePhotoCount').textContent = `Photo ${itemIdx} of ${App.items.length}`;

            document.getElementById('origImg').src = item.origUrl;
            document.getElementById('origSize').textContent = formatBytes(item.file.size);
            prevPanel.className = 'preview-panel visible';

            if (item.status === 'done' && item.resultBlob) {
                document.getElementById('resultImg').src = item.resultUrl;
                document.getElementById('resultSize').textContent = formatBytes(item.resultBlob.size);
                
                actions.className = 'actions visible';
                studioPanel.classList.add('visible');
                updateExportPreview();

                const editorPanel = document.getElementById('editorPanel');
                if (editorPanel && editorPanel.style.display !== 'none') {
                    showEditor(item.resultBlob);
                }
            } else if (item.status === 'processing') {
                document.getElementById('resultImg').src = item.resultUrl || '';
                document.getElementById('resultSize').textContent = `Processing... ${Math.round(item.progress)}%`;
                actions.className = 'actions';
                studioPanel.classList.remove('visible'); 
                hideEditor();
            } else if (item.status === 'error') {
                document.getElementById('resultImg').src = '';
                document.getElementById('resultSize').textContent = item.errorMsg || 'Failed';
                actions.className = 'actions';
                studioPanel.classList.remove('visible'); 
                hideEditor();
            } else {
                document.getElementById('resultImg').src = '';
                document.getElementById('resultSize').textContent = 'Queued...';
                actions.className = 'actions';
                studioPanel.classList.remove('visible'); 
                hideEditor();
            }
        }

        // ── Undo / Redo Stack & Reset ───────────────────────────────────────────────
        function updateHistoryButtons() {
            const item = App.items.find(i => i.id === App.activeId);
            const undoBtn = document.getElementById('undoBtn');
            const redoBtn = document.getElementById('redoBtn');
            if (!item || !item.history) {
                undoBtn.disabled = true;
                redoBtn.disabled = true;
                return;
            }
            undoBtn.disabled = item.historyIdx <= 0;
            redoBtn.disabled = item.historyIdx >= item.history.length - 1;
        }

        async function reRenderEditorResult(item) {
            const feather = parseInt(document.getElementById('edgeFeatherSlider')?.value || '0', 10);
            const blob = await applyMaskToImage(item.file, item.currentMask, item.maskW, item.maskH, feather);
            item.resultBlob = blob;
            if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
            item.resultUrl = URL.createObjectURL(blob);
            item.thumbUrl = item.resultUrl;
            document.getElementById('resultImg').src = item.resultUrl;
            updateExportPreview();
            updateEditorResult(blob);
            renderBatchUI();
            updateHistoryButtons();
        }

        function undoEdit() {
            const item = App.items.find(i => i.id === App.activeId);
            if (!item || item.historyIdx <= 0) return;
            item.historyIdx--;
            item.currentMask = new Float32Array(item.history[item.historyIdx]);
            reRenderEditorResult(item);
        }

        function redoEdit() {
            const item = App.items.find(i => i.id === App.activeId);
            if (!item || item.historyIdx >= item.history.length - 1) return;
            item.historyIdx++;
            item.currentMask = new Float32Array(item.history[item.historyIdx]);
            reRenderEditorResult(item);
        }

        function resetToBaselineCutout() {
            const item = App.items.find(i => i.id === App.activeId);
            if (!item || !item.originalMask) return;
            if (!confirm('Reset all brush edits and return to original AI cutout?')) return;
            item.currentMask = new Float32Array(item.originalMask);
            item.history.push(new Float32Array(item.originalMask));
            item.historyIdx = item.history.length - 1;
            reRenderEditorResult(item);
        }

        // ── Studio Compositing & Full Source Resolution Export ──────────────────────
        async function generateCompositeBlob(item, format = 'image/png') {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = async () => {
                    const c = document.createElement('canvas');
                    c.width = img.naturalWidth || img.width;
                    c.height = img.naturalHeight || img.height;
                    const ctx = c.getContext('2d');
                    const w = c.width, h = c.height;

                    const bgType = document.getElementById('bgType')?.value || 'transparent';
                    const color = document.getElementById('bgColorPicker')?.value || '#ffffff';
                    const gradType = document.getElementById('bgGradientSelect')?.value || 'warm';
                    const blurRad = parseInt(document.getElementById('blurRadiusSlider')?.value || '15', 10);
                    const shadow = document.getElementById('shadowType')?.value || 'none';

                    // 1. Render Background
                    if (bgType === 'color' || (bgType === 'transparent' && format === 'image/jpeg')) {
                        ctx.fillStyle = bgType === 'color' ? color : '#ffffff';
                        ctx.fillRect(0, 0, w, h);
                    } else if (bgType === 'gradient') {
                        let g = ctx.createLinearGradient(0, 0, w, h);
                        if (gradType === 'warm') { g.addColorStop(0, '#f8f4ec'); g.addColorStop(1, '#e8dec8'); }
                        else if (gradType === 'clean') { g.addColorStop(0, '#f8fafc'); g.addColorStop(1, '#cbd5e1'); }
                        else if (gradType === 'editorial') { g.addColorStop(0, '#efeae2'); g.addColorStop(1, '#d8cfc4'); }
                        else if (gradType === 'sage') { g.addColorStop(0, '#f0f5f1'); g.addColorStop(1, '#d5e5da'); }
                        else if (gradType === 'sand') { g.addColorStop(0, '#fcfbf7'); g.addColorStop(1, '#e6dfd1'); }
                        ctx.fillStyle = g;
                        ctx.fillRect(0, 0, w, h);
                    } else if (bgType === 'blur') {
                        const orig = new Image();
                        orig.src = item.origUrl;
                        await new Promise(r => orig.onload = r);
                        ctx.save();
                        ctx.filter = `blur(${Math.round(blurRad * (w / 800))}px)`;
                        ctx.drawImage(orig, -20, -20, w + 40, h + 40);
                        ctx.restore();
                    } else if (bgType === 'custom' && item.customBgBlob) {
                        const customImg = new Image();
                        const customUrl = URL.createObjectURL(item.customBgBlob);
                        await new Promise(r => { customImg.onload = r; customImg.onerror = r; customImg.src = customUrl; });
                        URL.revokeObjectURL(customUrl);
                        if (customImg.naturalWidth) {
                            // cover-fit so the background keeps its aspect ratio
                            const sc = Math.max(w / customImg.naturalWidth, h / customImg.naturalHeight);
                            const dw = customImg.naturalWidth * sc, dh = customImg.naturalHeight * sc;
                            ctx.drawImage(customImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
                        }
                    }

                    // 2. Render Product Shadows
                    if (shadow === 'drop') {
                        ctx.save();
                        ctx.shadowColor = 'rgba(30, 26, 18, 0.35)';
                        ctx.shadowBlur = Math.round(Math.max(w, h) * 0.03);
                        ctx.shadowOffsetX = Math.round(w * 0.015);
                        ctx.shadowOffsetY = Math.round(h * 0.02);
                        ctx.drawImage(img, 0, 0, w, h);
                        ctx.restore();
                    } else if (shadow === 'floor') {
                        const shadowW = Math.round(w * 0.75);
                        const shadowH = Math.round(h * 0.07);
                        const shadowY = Math.round(h * 0.93);
                        const grad = ctx.createRadialGradient(w / 2, shadowY, 0, w / 2, shadowY, shadowW / 2);
                        grad.addColorStop(0, 'rgba(30, 26, 18, 0.45)');
                        grad.addColorStop(0.5, 'rgba(30, 26, 18, 0.18)');
                        grad.addColorStop(1, 'rgba(30, 26, 18, 0)');
                        ctx.save();
                        ctx.translate(w / 2, shadowY);
                        ctx.scale(1, 0.22);
                        ctx.fillStyle = grad;
                        ctx.beginPath();
                        ctx.arc(0, 0, shadowW / 2, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.restore();
                    }

                    // 3. Draw Main Cutout
                    ctx.drawImage(img, 0, 0, w, h);

                    c.toBlob(resolve, format, 0.92);
                };
                img.src = item.resultUrl;
            });
        }

        async function updateExportPreview() {
            const item = App.items.find(i => i.id === App.activeId);
            if (!item || !item.resultBlob) return;

            const format = document.getElementById('exportFormat').value;
            const bgType = document.getElementById('bgType').value;
            const shadow = document.getElementById('shadowType').value;
            const color = document.getElementById('bgColorPicker').value;

            // Update output file extension
            const ext = format === 'image/jpeg' ? 'jpg' : (format === 'image/webp' ? 'webp' : 'png');
            const bgSuffix = { transparent: 'no-bg', color: 'solid-bg', gradient: 'studio-bg', blur: 'blur-bg', custom: 'custom-bg' }[bgType] || 'no-bg';
            const shadowSuffix = shadow === 'drop' ? '-drop-shadow' : (shadow === 'floor' ? '-floor-shadow' : '');
            item.outputName = item.name.replace(/\.[^.]+$/, '') + '-' + bgSuffix + shadowSuffix + '.' + ext;

            const resultImg = document.getElementById('resultImg');
            const resultWrap = document.getElementById('resultImgWrap');

            if (bgType === 'transparent' && format === 'image/png' && shadow === 'none') {
                const dl = document.getElementById('downloadBtn');
                dl.href = item.resultUrl;
                dl.download = item.outputName;
                resultWrap.classList.add('checkerboard');
                resultImg.style.background = 'transparent';
                return;
            }

            const compositeBlob = await generateCompositeBlob(item, format);
            const compositeUrl = URL.createObjectURL(compositeBlob);

            const dl = document.getElementById('downloadBtn');
            dl.href = compositeUrl;
            dl.download = item.outputName;

            resultImg.src = compositeUrl;
            if (bgType === 'transparent') {
                resultWrap.classList.add('checkerboard');
            } else {
                resultWrap.classList.remove('checkerboard');
            }
        }

        // ── Batch ZIP Export ────────────────────────────────────────────────────────
        async function downloadAllAsZip() {
            const doneItems = App.items.filter(i => i.status === 'done' && i.resultBlob);
            if (!doneItems.length) return;

            const btn = document.getElementById('downloadAllBtn');
            const origHtml = btn.innerHTML;
            btn.innerHTML = `<span class="mini-spinner" style="border-top-color:var(--cream);margin-right:6px"></span> Zipping...`;
            btn.disabled = true;

            try {
                const zip = new JSZip();
                const format = document.getElementById('exportFormat').value;
                const usedNames = new Set();

                for (const item of doneItems) {
                    let name = item.outputName;
                    if (usedNames.has(name)) {
                        const match = name.match(/^(.*)(\.[^.]+)$/);
                        let count = 1;
                        while (usedNames.has(`${match ? match[1] : name}_${count}${match ? match[2] : ''}`)) {
                            count++;
                        }
                        name = `${match ? match[1] : name}_${count}${match ? match[2] : ''}`;
                    }
                    usedNames.add(name);

                    // Generate full-resolution composite for each item
                    const compositeBlob = await generateCompositeBlob(item, format);
                    zip.file(name, compositeBlob);
                }

                const zipBlob = await zip.generateAsync({ type: 'blob' });
                const zipUrl = URL.createObjectURL(zipBlob);
                const a = document.createElement('a');
                a.href = zipUrl;
                a.download = `erased-photos-${Date.now()}.zip`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => URL.revokeObjectURL(zipUrl), 10000);
            } catch (err) {
                console.error('ZIP packaging failed', err);
                alert('Failed to generate ZIP archive: ' + err.message);
            } finally {
                btn.innerHTML = origHtml;
                btn.disabled = false;
            }
        }

        // ── 1:1 Full-Resolution Inspector ───────────────────────────────────────────
        function openFullResModal() {
            const item = App.items.find(i => i.id === App.activeId);
            if (!item || !item.resultBlob) return;
            const fullImg = document.getElementById('fullResImg');
            const title = document.getElementById('fullResTitle');
            fullImg.src = item.resultUrl;
            fullImg.onload = () => {
                title.textContent = `1:1 Native Resolution (${fullImg.naturalWidth} × ${fullImg.naturalHeight} px)`;
            };
            openModal('fullResModal');
        }

        // ── Event Bindings ──────────────────────────────────────────────────────────
        function bindStudioControls() {
            const bgType = document.getElementById('bgType');
            const colorControls = document.getElementById('bgColorControls');
            const colorPicker = document.getElementById('bgColorPicker');
            const gradSelect = document.getElementById('bgGradientSelect');
            const blurControls = document.getElementById('bgBlurControls');
            const blurSlider = document.getElementById('blurRadiusSlider');
            const blurVal = document.getElementById('blurRadiusVal');
            const customControls = document.getElementById('bgCustomControls');
            const customFileInput = document.getElementById('bgImageFile');
            const customName = document.getElementById('bgCustomName');
            const shadowType = document.getElementById('shadowType');
            const exportFormat = document.getElementById('exportFormat');
            const featherSlider = document.getElementById('edgeFeatherSlider');
            const featherVal = document.getElementById('edgeFeatherVal');

            bgType.addEventListener('change', () => {
                const val = bgType.value;
                colorControls.style.display = val === 'color' ? 'flex' : 'none';
                gradSelect.style.display = val === 'gradient' ? 'block' : 'none';
                blurControls.style.display = val === 'blur' ? 'flex' : 'none';
                customControls.style.display = val === 'custom' ? 'flex' : 'none';
                updateExportPreview();
            });

            colorPicker.addEventListener('input', updateExportPreview);

            document.querySelectorAll('.swatch-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    colorPicker.value = btn.dataset.color;
                    updateExportPreview();
                });
            });

            gradSelect.addEventListener('change', updateExportPreview);

            blurSlider.addEventListener('input', () => {
                blurVal.textContent = blurSlider.value + 'px';
                updateExportPreview();
            });

            customFileInput.addEventListener('change', (e) => {
                const file = e.target.files?.[0];
                if (file) {
                    customName.textContent = file.name;
                    // Apply to every photo in the batch so "Download all" stays consistent
                    App.items.forEach(i => { i.customBgBlob = file; });
                    updateExportPreview();
                }
            });

            shadowType.addEventListener('change', updateExportPreview);
            exportFormat.addEventListener('change', updateExportPreview);

            featherSlider.addEventListener('input', async () => {
                featherVal.textContent = featherSlider.value + 'px';
                const item = App.items.find(i => i.id === App.activeId);
                if (item && item.currentMask) {
                    reRenderEditorResult(item);
                }
            });

            document.getElementById('fullResToggleBtn').addEventListener('click', openFullResModal);
        }

        function bindEditorButtons() {
            const applyBtn = document.getElementById('applyBrushBtn');
            const editToggle = document.getElementById('editToggleBtn');
            
            document.getElementById('undoBtn').addEventListener('click', undoEdit);
            document.getElementById('redoBtn').addEventListener('click', redoEdit);

            if (applyBtn) {
                applyBtn.addEventListener('click', async () => {
                    const item = App.items.find(i => i.id === App.activeId);
                    if (!item || !item.file || !item.currentMask) return;
                    applyBtn.textContent = 'Applying...';
                    applyBtn.disabled = true;

                    const brushCanvas = getBrushCanvas();
                    const bakedMask = bakeBrushIntoMask(item.currentMask, item.maskW, item.maskH, brushCanvas);
                    
                    item.history = item.history.slice(0, item.historyIdx + 1);
                    item.history.push(new Float32Array(bakedMask));
                    item.historyIdx++;

                    item.currentMask = bakedMask;
                    brushCanvas.getContext('2d').clearRect(0, 0, brushCanvas.width, brushCanvas.height);

                    const feather = parseInt(document.getElementById('edgeFeatherSlider')?.value || '0', 10);
                    const blob = await applyMaskToImage(item.file, item.currentMask, item.maskW, item.maskH, feather);
                    item.resultBlob = blob;
                    if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
                    item.resultUrl = URL.createObjectURL(blob);
                    item.thumbUrl = item.resultUrl;

                    document.getElementById('resultImg').src = item.resultUrl;
                    document.getElementById('resultSize').textContent = formatBytes(blob.size);
                    updateExportPreview(); 
                    updateEditorResult(blob);
                    renderBatchUI();

                    applyBtn.textContent = 'Apply edits';
                    applyBtn.disabled = false;
                });
            }

            if (editToggle) {
                editToggle.addEventListener('click', () => {
                    const panel = document.getElementById('editorPanel');
                    const hidden = panel.style.display === 'none';
                    if (hidden) {
                        const item = App.items.find(i => i.id === App.activeId);
                        if (!item || !item.resultBlob) {
                            alert('Please wait for this photo to finish processing before editing.');
                            return;
                        }
                        showEditor(item.resultBlob);
                    } else {
                        hideEditor();
                    }
                    editToggle.textContent = hidden ? 'Hide editor' : 'Edit with brush';
                });
            }
        }

        function bindActions() {
            document.getElementById('copyBtn').addEventListener('click', async () => {
                const item = App.items.find(i => i.id === App.activeId);
                if (!item || !item.resultBlob) return;
                const btn = document.getElementById('copyBtn');
                try {
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': item.resultBlob })]);
                    const orig = btn.innerHTML;
                    btn.textContent = 'Copied';
                    setTimeout(() => { btn.innerHTML = orig; }, 2000);
                } catch {
                    btn.textContent = 'Copy not supported';
                    setTimeout(() => {
                        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:15px;height:15px;flex-shrink:0"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy to clipboard`;
                    }, 2000);
                }
            });

            document.getElementById('newBtn').addEventListener('click', clearAll);
            document.getElementById('clearAllBtn').addEventListener('click', clearAll);
            document.getElementById('downloadAllBtn').addEventListener('click', downloadAllAsZip);
        }

        function bindDropZone() {
            const zone = document.getElementById('dropZone');
            const input = document.getElementById('fileInput');
            const folderInput = document.getElementById('folderInput'); 

            zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
            zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
            zone.addEventListener('drop', e => {
                e.preventDefault();
                zone.classList.remove('drag-over');
                if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
            });

            input.addEventListener('change', () => {
                if (input.files?.length) {
                    addFiles(input.files);
                    input.value = '';
                }
            });

            folderInput.addEventListener('change', () => {
                if (folderInput.files?.length) {
                    addFiles(folderInput.files);
                    folderInput.value = '';
                }
            });

            document.addEventListener('paste', e => {
                const files = [];
                for (const item of (e.clipboardData?.items || [])) {
                    if (item.type.startsWith('image/')) {
                        const f = item.getAsFile();
                        if (f) files.push(f);
                    }
                }
                if (files.length) addFiles(files);
            });

            window.addEventListener('dragover', e => {
                if (e.dataTransfer?.types?.includes('Files')) {
                    e.preventDefault();
                }
            });
            window.addEventListener('drop', e => {
                if (e.target.closest('#dropZone')) return;
                if (e.dataTransfer?.files?.length) {
                    e.preventDefault();
                    addFiles(e.dataTransfer.files);
                }
            });
        }

        function bindQualityButtons() {
            document.querySelectorAll('.quality-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const mode = e.currentTarget.dataset.quality;
                    if (mode) setQualityMode(mode);
                });
            });

            document.getElementById('subjectTuning').addEventListener('change', () => {
                // If there is an active item, re-segment or refine
                const item = App.items.find(i => i.id === App.activeId);
                if (item && item.currentMask) {
                    reRenderEditorResult(item);
                }
            });
        }

        function setQualityMode(mode) {
            App.quality = mode;
            document.querySelectorAll('.quality-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.quality === mode);
            });
            const note = document.getElementById('qualityNote');
            if (note) {
                note.textContent = {
                    ultra: 'Crisp edges and halo removal are on for Ultra HD.',
                    fast: 'Balanced speed. Smooth edges, no halo removal.',
                    draft: 'Quick preview. Lowest resolution, no edge refinement.'
                }[mode] || '';
            }
            const px = document.getElementById('qualityPx');
            if (px) px.textContent = getMaxDimension() + 'px';
        }

        document.addEventListener('DOMContentLoaded', () => {
            bindDropZone();
            bindActions();
            bindQualityButtons();
            bindStudioControls(); 
            initBrush(onBrushStroke);
            bindEditorButtons();
        });

// ── UI bridge: segmented controls / cards drive the underlying <select>s ──
// ── Figma UI bridge: segmented controls / cards drive the underlying <select>s ──
        (function () {
            const controls = Array.from(document.querySelectorAll('[data-bridge]'));
            const ids = [...new Set(controls.map(c => c.dataset.bridge))];
            const formatNotes = {
                'image/png': 'Lossless with a transparent background.',
                'image/webp': 'Compact file size, keeps transparency.',
                'image/jpeg': 'Smallest file. Uses a solid background.'
            };
            const formatNames = { 'image/png': 'PNG', 'image/webp': 'WebP', 'image/jpeg': 'JPEG' };

            function sync(id) {
                const sel = document.getElementById(id);
                if (!sel) return;
                controls.filter(c => c.dataset.bridge === id).forEach(c => {
                    const on = c.dataset.value === sel.value;
                    c.classList.toggle('active', on);
                    c.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
                if (id === 'subjectTuning') {
                    document.getElementById('subjectState').textContent = sel.value === 'auto' ? 'AUTO' : sel.options[sel.selectedIndex].text.toUpperCase();
                } else if (id === 'exportFormat') {
                    document.getElementById('formatNote').textContent = formatNotes[sel.value] || '';
                    document.getElementById('downloadLabel').textContent = 'Download ' + (formatNames[sel.value] || 'Output');
                } else if (id === 'bgGradientSelect') {
                    document.getElementById('presetName').textContent = sel.options[sel.selectedIndex].text;
                }
            }

            function setSelect(id, value) {
                const sel = document.getElementById(id);
                if (!sel) return;
                sel.value = value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            }

            controls.forEach(c => c.addEventListener('click', () => {
                const sel = document.getElementById(c.dataset.bridge);
                let v = c.dataset.value;
                if (c.dataset.toggle !== undefined && sel.value === v) v = c.dataset.toggle;
                if (c.dataset.also) {
                    const [k, val] = c.dataset.also.split('=');
                    if (document.getElementById(k).value !== val) setSelect(k, val);
                }
                setSelect(c.dataset.bridge, v);
            }));

            ids.forEach(id => {
                const sel = document.getElementById(id);
                sel.addEventListener('change', () => { sync(id); if (id === 'bgType') sync('bgGradientSelect'); });
                sync(id);
            });
            // Keep the "Studio presets" ring honest: only highlight when the Studio background is active.
            const bgType = document.getElementById('bgType');
            const dots = document.querySelectorAll('.dot');
            function syncDots() { dots.forEach(d => { if (bgType.value !== 'gradient') d.classList.remove('active'); }); }
            bgType.addEventListener('change', syncDots);
            document.getElementById('bgGradientSelect').addEventListener('change', syncDots);
            syncDots();

            // Add-a-folder button inside the drop zone
            document.getElementById('addFolderBtn').addEventListener('click', e => {
                e.preventDefault(); e.stopPropagation();
                document.getElementById('folderInput').click();
            });

            // Compare slider / side-by-side
            const canvasCard = document.getElementById('canvasCard');
            const stage = document.getElementById('previewPanel');
            const handle = document.getElementById('cmpHandle');
            const compareBtn = document.getElementById('compareToggleBtn');
            const setPos = x => {
                const r = stage.getBoundingClientRect();
                const p = Math.max(0, Math.min(100, ((x - r.left) / r.width) * 100));
                stage.style.setProperty('--cmp', p + '%');
            };
            let dragging = false;
            stage.addEventListener('pointerdown', e => {
                if (canvasCard.classList.contains('split')) return;
                dragging = true; stage.setPointerCapture(e.pointerId); setPos(e.clientX);
            });
            stage.addEventListener('pointermove', e => { if (dragging) setPos(e.clientX); });
            ['pointerup', 'pointercancel'].forEach(t => stage.addEventListener(t, () => { dragging = false; }));
            compareBtn.addEventListener('click', () => {
                const split = canvasCard.classList.toggle('split');
                compareBtn.classList.toggle('active', !split);
            });
            document.getElementById('compareFitBtn').addEventListener('click', () => {
                stage.style.setProperty('--cmp', '50%');
                canvasCard.classList.remove('split');
                compareBtn.classList.add('active');
            });

            // Toggle "has-photo" so the canvas chips enable once a photo is active
            const bar = document.getElementById('activePhotoBar');
            new MutationObserver(() => canvasCard.classList.toggle('has-photo', bar.classList.contains('visible')))
                .observe(bar, { attributes: true, attributeFilter: ['class'] });
        })();
