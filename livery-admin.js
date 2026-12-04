/* Echo Air Group — Livery Library admin management */
(() => {
    "use strict";
    const API_BASE = "https://echo-air-group-api.onrender.com/api";
    const TOKEN_KEY = "eag_admin_token";
    const $ = selector => document.querySelector(selector);
    const allowedFile = /\.(zip|7z|rar|ptp|tar|tgz|gz|livery|acf|dds|png|jpe?g)$/i;
    let aircraft = [];
    let liveries = [];
    let editingAircraftId = null;
    let loading = false;
    let uploading = false;
    let storageConfigured = false;

    function authHeaders() {
        const token = sessionStorage.getItem(TOKEN_KEY) || "";
        return token ? { Authorization: "Bearer " + token } : {};
    }

    async function request(path, options = {}) {
        const headers = { ...authHeaders(), ...(options.headers || {}) };
        if (options.body !== undefined) headers["Content-Type"] = "application/json";
        const response = await fetch(API_BASE + path, { ...options, headers });
        const raw = await response.text();
        let payload = {};
        try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { error: raw || "Unexpected response." }; }
        if (!response.ok) {
            const error = new Error(payload.error || "Request failed (" + response.status + ").");
            error.status = response.status;
            throw error;
        }
        return payload;
    }

    function showStatus(selector, message, isError = false) {
        const node = $(selector);
        if (!node) return;
        node.textContent = message;
        node.classList.add("show");
        node.classList.toggle("error", isError);
    }
    function clearStatus(selector) {
        const node = $(selector);
        if (!node) return;
        node.textContent = "";
        node.classList.remove("show", "error");
    }
    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function simulatorLabel(value) {
        return ({ msfs2020: "MSFS 2020", msfs2024: "MSFS 2024", xplane: "X-Plane" })[value] || value;
    }
    function formatBytes(value) {
        const bytes = Number(value || 0);
        if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
        const units = ["B", "KB", "MB", "GB", "TB"];
        const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
        return (bytes / Math.pow(1024, index)).toFixed(index > 1 ? 2 : 0) + " " + units[index];
    }
    function setStorage(storage, configured) {
        storageConfigured = Boolean(configured);
        const used = Number(storage && storage.usedBytes || 0);
        const limit = Number(storage && storage.limitBytes || 9 * 1024 * 1024 * 1024);
        const percent = Math.max(0, Math.min(100, Number(storage && storage.usedPercent || 0)));
        $("#liveryStorageTitle").textContent = formatBytes(used) + " used of " + formatBytes(limit);
        $("#liveryStorageDetail").textContent = formatBytes(Math.max(0, limit - used)) + " remaining · 9 GiB application safety limit";
        $("#liveryStorageBar").style.width = percent + "%";
        $("#liveryStorageState").textContent = storageConfigured ? "Connected" : "Needs setup";
        $("#liveryStorageSetup").hidden = storageConfigured;
        $("#liveryUploadButton").disabled = !storageConfigured || uploading || !aircraft.length;
        renderQueue();
    }
    function refreshAircraftSelect(selectedId) {
        const select = $("#liveryUploadAircraft");
        const current = selectedId === undefined ? select.value : String(selectedId || "");
        select.replaceChildren();
        const placeholder = make("option", "", aircraft.length ? "Select an aircraft" : "Create an aircraft block first");
        placeholder.value = "";
        select.appendChild(placeholder);
        aircraft.forEach(item => {
            const option = make("option", "", [item.manufacturer, item.name].filter(Boolean).join(" · "));
            option.value = String(item.id);
            select.appendChild(option);
        });
        if (aircraft.some(item => String(item.id) === current)) select.value = current;
    }
    function renderAircraft() {
        const list = $("#liveryAircraftAdminList");
        list.replaceChildren();
        refreshAircraftSelect();
        if (!aircraft.length) {
            list.appendChild(make("div", "admin-empty", "No aircraft blocks yet. Create your first aircraft above."));
            return;
        }
        aircraft.forEach(item => {
            const row = make("article", "livery-admin-aircraft-row");
            const main = make("div");
            main.appendChild(make("strong", "livery-admin-row-title", item.name));
            const meta = make("div", "livery-admin-row-meta");
            [item.manufacturer, item.addon_name || "No add-on specified", Number(item.livery_count || 0) + " liveries", item.published ? "Published" : "Draft"].filter(Boolean).forEach(value => meta.appendChild(make("span", "", value)));
            main.appendChild(meta);
            const actions = make("div", "livery-admin-row-actions");
            const edit = make("button", "admin-button secondary", "Edit");
            edit.type = "button";
            edit.addEventListener("click", () => editAircraft(item));
            const remove = make("button", "admin-button danger", "Delete");
            remove.type = "button";
            remove.addEventListener("click", () => deleteAircraft(item));
            actions.append(edit, remove);
            row.append(main, actions);
            list.appendChild(row);
        });
    }
    function renderFiles() {
        const list = $("#liveryFileAdminList");
        list.replaceChildren();
        $("#liveryFileAdminCount").textContent = liveries.length + (liveries.length === 1 ? " file" : " files");
        if (!liveries.length) {
            list.appendChild(make("div", "admin-empty", "No files uploaded yet. Select an aircraft and add your first livery files above."));
            return;
        }
        const names = new Map(aircraft.map(item => [String(item.id), item.name]));
        liveries.forEach(item => {
            const row = make("article", "livery-admin-file-row");
            const main = make("div", "livery-admin-file-main");
            main.appendChild(make("strong", "livery-admin-row-title", item.display_name + (item.registration ? " · " + item.registration : "")));
            main.appendChild(make("div", "livery-admin-row-meta", [names.get(String(item.aircraft_id)) || "Aircraft", simulatorLabel(item.simulator), item.filename, formatBytes(item.size_bytes), item.published ? "Public" : "Hidden"].join(" · ")));
            const actions = make("div", "livery-admin-row-actions");
            const edit = make("button", "admin-button secondary", "Edit");
            edit.type = "button";
            edit.addEventListener("click", () => editLivery(item));
            const remove = make("button", "admin-button danger", "Delete file");
            remove.type = "button";
            remove.addEventListener("click", () => deleteLivery(item));
            actions.append(edit, remove);
            row.append(main, actions);
            list.appendChild(row);
        });
    }
    async function loadLibrary() {
        if (loading || !sessionStorage.getItem(TOKEN_KEY)) return;
        loading = true;
        try {
            const data = await request("/admin/liveries");
            aircraft = Array.isArray(data.aircraft) ? data.aircraft : [];
            liveries = Array.isArray(data.liveries) ? data.liveries : [];
            const counts = new Map();
            liveries.forEach(item => counts.set(String(item.aircraft_id), (counts.get(String(item.aircraft_id)) || 0) + 1));
            aircraft.forEach(item => { item.livery_count = counts.get(String(item.id)) || 0; });
            setStorage(data.storage, data.storageConfigured);
            renderAircraft();
            renderFiles();
        } catch (error) {
            showStatus("#liveryAircraftStatus", error.message, true);
            showStatus("#liveryUploadStatus", error.message, true);
        } finally {
            loading = false;
        }
    }
    function resetAircraftForm() {
        editingAircraftId = null;
        $("#liveryAircraftForm").reset();
        $("#liveryAircraftId").value = "";
        $("#liveryAircraftSort").value = "0";
        $("#liveryAircraftPublished").checked = true;
        $("#liveryAircraftFormTitle").textContent = "Add an aircraft block";
        $("#liveryAircraftSaveButton").textContent = "Add aircraft block";
        $("#liveryAircraftCancelEdit").hidden = true;
        clearStatus("#liveryAircraftStatus");
    }
    function editAircraft(item) {
        editingAircraftId = String(item.id);
        $("#liveryAircraftId").value = String(item.id);
        $("#liveryAircraftName").value = item.name || "";
        $("#liveryAircraftManufacturer").value = item.manufacturer || "";
        $("#liveryAircraftAddon").value = item.addon_name || "";
        $("#liveryAircraftImage").value = item.image_url || "";
        $("#liveryAircraftSort").value = String(item.sort_order || 0);
        $("#liveryAircraftDescription").value = item.description || "";
        $("#liveryAircraftPublished").checked = Boolean(item.published);
        $("#liveryAircraftFormTitle").textContent = "Edit aircraft block";
        $("#liveryAircraftSaveButton").textContent = "Save aircraft changes";
        $("#liveryAircraftCancelEdit").hidden = false;
        clearStatus("#liveryAircraftStatus");
        $("#liveryAircraftForm").scrollIntoView({ behavior: "smooth", block: "center" });
    }
    async function deleteAircraft(item) {
        const count = liveries.filter(file => String(file.aircraft_id) === String(item.id)).length;
        if (count) {
            window.alert("Remove the " + count + " livery file(s) from this aircraft before deleting the aircraft block.");
            return;
        }
        if (!window.confirm("Delete the aircraft block “" + item.name + "”?")) return;
        try {
            await request("/admin/livery-aircraft/" + encodeURIComponent(item.id), { method: "DELETE" });
            await loadLibrary();
            showStatus("#liveryAircraftStatus", "Aircraft block deleted.");
        } catch (error) { showStatus("#liveryAircraftStatus", error.message, true); }
    }
    function filenameTitle(filename) {
        return String(filename || "").replace(/\\/g, "/").split("/").pop().replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120);
    }
    function findRegistration(filename) {
        const match = String(filename || "").toUpperCase().match(/\b[A-Z0-9]{1,3}-[A-Z0-9]{2,6}\b/);
        return match ? match[0] : "";
    }
    function collectFiles() {
        const selected = [...Array.from($("#liveryUploadFiles").files || []), ...Array.from($("#liveryUploadFolder").files || [])];
        const seen = new Set();
        return selected.filter(file => {
            const key = file.name + ":" + file.size + ":" + file.lastModified;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }
    function renderQueue() {
        const files = collectFiles();
        const queue = $("#liveryUploadQueue");
        if (!queue) return;
        if (!files.length) {
            queue.textContent = "No files selected.";
            $("#liveryUploadButton").disabled = !storageConfigured || uploading || !aircraft.length;
            return;
        }
        const accepted = files.filter(file => allowedFile.test(file.name) && file.size > 0);
        const rejected = files.length - accepted.length;
        queue.textContent = accepted.length + " supported file(s) selected · " +
            formatBytes(accepted.reduce((sum, file) => sum + file.size, 0)) +
            (rejected ? "\n" + rejected + " unsupported or empty file(s) will be skipped." : "") +
            "\n" + accepted.slice(0, 12).map(file => file.name + " · " + formatBytes(file.size)).join("\n") +
            (accepted.length > 12 ? "\n… and " + (accepted.length - 12) + " more" : "");
        $("#liveryUploadButton").disabled = !storageConfigured || uploading || !accepted.length || !$("#liveryUploadAircraft").value;
    }
    function uploadFile(url, file, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("PUT", url);
            xhr.setRequestHeader("Content-Type", "application/octet-stream");
            xhr.upload.addEventListener("progress", event => {
                if (event.lengthComputable && onProgress) onProgress(Math.round(event.loaded / event.total * 100));
            });
            xhr.addEventListener("load", () => {
                if (xhr.status >= 200 && xhr.status < 300) resolve();
                else reject(new Error("Cloud storage rejected " + file.name + " (HTTP " + xhr.status + "). Check the bucket CORS settings and try again."));
            });
            xhr.addEventListener("error", () => reject(new Error("Upload connection failed for " + file.name + ".")));
            xhr.addEventListener("abort", () => reject(new Error("Upload cancelled for " + file.name + ".")));
            xhr.send(file);
        });
    }
    async function uploadSelectedFiles(event) {
        event.preventDefault();
        if (uploading) return;
        clearStatus("#liveryUploadStatus");
        const files = collectFiles();
        const supported = files.filter(file => allowedFile.test(file.name) && file.size > 0);
        const skipped = files.length - supported.length;
        const aircraftId = $("#liveryUploadAircraft").value;
        const simulator = $("#liveryUploadSimulator").value;
        if (!aircraftId) return showStatus("#liveryUploadStatus", "Choose an aircraft block first.", true);
        if (!supported.length) return showStatus("#liveryUploadStatus", "Choose at least one supported file.", true);
        uploading = true;
        $("#liveryUploadButton").disabled = true;
        $("#liveryUploadProgressBar").style.width = "0%";
        let completed = 0;
        const total = supported.length;
        try {
            for (const file of supported) {
                const label = (completed + 1) + "/" + total + " · " + file.name;
                showStatus("#liveryUploadStatus", "Preparing " + label);
                const ticket = await request("/admin/liveries/upload-url", {
                    method: "POST",
                    body: JSON.stringify({ filename: file.name, sizeBytes: file.size })
                });
                try {
                    await uploadFile(ticket.uploadUrl, file, percent => {
                        const overall = Math.round(((completed + percent / 100) / total) * 100);
                        $("#liveryUploadProgressBar").style.width = overall + "%";
                        showStatus("#liveryUploadStatus", "Uploading " + label + " · " + percent + "%");
                    });
                    const multiple = total > 1;
                    const displayName = !multiple && $("#liveryUploadDisplayName").value.trim()
                        ? $("#liveryUploadDisplayName").value.trim() : filenameTitle(file.name);
                    const registration = !multiple && $("#liveryUploadRegistration").value.trim()
                        ? $("#liveryUploadRegistration").value.trim() : findRegistration(file.name);
                    await request("/admin/liveries", {
                        method: "POST",
                        body: JSON.stringify({ aircraftId, simulator, storageKey: ticket.storageKey, displayName: displayName || file.name, registration, description: "" })
                    });
                    completed += 1;
                    $("#liveryUploadProgressBar").style.width = Math.round(completed / total * 100) + "%";
                } catch (error) {
                    await request("/admin/liveries/upload-cancel", { method: "POST", body: JSON.stringify({ storageKey: ticket.storageKey }) }).catch(() => {});
                    throw error;
                }
            }
            $("#liveryUploadFiles").value = "";
            $("#liveryUploadFolder").value = "";
            $("#liveryUploadDisplayName").value = "";
            $("#liveryUploadRegistration").value = "";
            $("#liveryUploadQueue").textContent = "No files selected.";
            showStatus("#liveryUploadStatus", "Uploaded " + completed + " livery file(s)." + (skipped ? " Skipped " + skipped + " unsupported file(s)." : ""));
            await loadLibrary();
        } catch (error) {
            showStatus("#liveryUploadStatus", error.message, true);
            await loadLibrary();
        } finally {
            uploading = false;
            renderQueue();
        }
    }
    function editLivery(item) {
        $("#liveryEditId").value = String(item.id);
        $("#liveryEditName").value = item.display_name || "";
        $("#liveryEditRegistration").value = item.registration || "";
        $("#liveryEditSimulator").value = item.simulator || "msfs2020";
        $("#liveryEditDescription").value = item.description || "";
        $("#liveryEditPublished").checked = Boolean(item.published);
        $("#liveryEditForm").hidden = false;
        clearStatus("#liveryEditStatus");
        $("#liveryEditForm").scrollIntoView({ behavior: "smooth", block: "center" });
    }
    async function deleteLivery(item) {
        if (!window.confirm("Permanently delete “" + item.display_name + "” and its stored file?")) return;
        try {
            await request("/admin/liveries/" + encodeURIComponent(item.id), { method: "DELETE" });
            $("#liveryEditForm").hidden = true;
            await loadLibrary();
            showStatus("#liveryUploadStatus", "Livery file deleted from the library and storage.");
        } catch (error) { showStatus("#liveryUploadStatus", error.message, true); }
    }

    $("#liveryAircraftForm").addEventListener("submit", async event => {
        event.preventDefault();
        clearStatus("#liveryAircraftStatus");
        const isEditing = Boolean(editingAircraftId);
        const payload = {
            name: $("#liveryAircraftName").value,
            manufacturer: $("#liveryAircraftManufacturer").value,
            addonName: $("#liveryAircraftAddon").value,
            imageUrl: $("#liveryAircraftImage").value,
            sortOrder: $("#liveryAircraftSort").value,
            description: $("#liveryAircraftDescription").value,
            published: $("#liveryAircraftPublished").checked
        };
        const button = $("#liveryAircraftSaveButton");
        button.disabled = true;
        try {
            const path = isEditing ? "/admin/livery-aircraft/" + encodeURIComponent(editingAircraftId) : "/admin/livery-aircraft";
            const result = await request(path, { method: isEditing ? "PATCH" : "POST", body: JSON.stringify(payload) });
            const selected = result.aircraft && result.aircraft.id;
            resetAircraftForm();
            await loadLibrary();
            refreshAircraftSelect(selected);
            showStatus("#liveryAircraftStatus", isEditing ? "Aircraft block updated." : "Aircraft block created.");
        } catch (error) { showStatus("#liveryAircraftStatus", error.message, true); }
        finally { button.disabled = false; }
    });
    $("#liveryAircraftCancelEdit").addEventListener("click", resetAircraftForm);
    $("#liveryUploadFiles").addEventListener("change", renderQueue);
    $("#liveryUploadFolder").addEventListener("change", renderQueue);
    $("#liveryUploadAircraft").addEventListener("change", renderQueue);
    $("#liveryUploadForm").addEventListener("submit", uploadSelectedFiles);
    $("#liveryRefreshButton").addEventListener("click", loadLibrary);
    $("#liveryEditCancel").addEventListener("click", () => { $("#liveryEditForm").hidden = true; });
    $("#liveryEditForm").addEventListener("submit", async event => {
        event.preventDefault();
        clearStatus("#liveryEditStatus");
        const id = $("#liveryEditId").value;
        try {
            await request("/admin/liveries/" + encodeURIComponent(id), {
                method: "PATCH",
                body: JSON.stringify({
                    displayName: $("#liveryEditName").value,
                    registration: $("#liveryEditRegistration").value,
                    simulator: $("#liveryEditSimulator").value,
                    description: $("#liveryEditDescription").value,
                    published: $("#liveryEditPublished").checked
                })
            });
            $("#liveryEditForm").hidden = true;
            await loadLibrary();
            showStatus("#liveryUploadStatus", "Livery details saved.");
        } catch (error) { showStatus("#liveryEditStatus", error.message, true); }
    });
    document.querySelector('[data-admin-tab="liveries"]')?.addEventListener("click", () => { void loadLibrary(); });
    window.addEventListener("focus", () => {
        const view = document.querySelector('[data-admin-view="liveries"]');
        if (view && !view.hidden && sessionStorage.getItem(TOKEN_KEY)) void loadLibrary();
    });
})();
