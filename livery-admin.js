/* Echo Air Group — Livery Library admin management */
(() => {
    "use strict";
    const API_BASE = "https://echo-air-group-api.onrender.com/api";
    const TOKEN_KEY = "eag_admin_token";
    const GITHUB_REPO = "echoairgroup/Echo-Air-Group";
    const GITHUB_API = "https://api.github.com";
    const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024 - 1;
    const $ = selector => document.querySelector(selector);
    const allowedFile = /\.(zip|7z|rar|ptp|tar|tgz|gz|livery|acf|dds|png|jpe?g)$/i;
    let aircraft = [];
    let liveries = [];
    let editingAircraftId = null;
    let loading = false;
    let uploading = false;
    let githubToken = "";
    let githubAccount = "";
    let storageSummary = { usedBytes: 0, fileCount: 0 };
    let pendingRelease = null;
    let pendingFiles = [];
    let pendingContext = null;
    let selectedImportRelease = null;
    let selectedImportAssets = [];
    let selectedImportAssetReleases = new Map();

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
    function setStorage(storage) {
        storageSummary = storage || { usedBytes: 0, fileCount: liveries.length };
        const used = Number(storageSummary.usedBytes || 0);
        const count = Number(storageSummary.fileCount ?? liveries.length);
        $("#liveryStorageTitle").textContent = formatBytes(used) + " stored on GitHub Releases";
        $("#liveryStorageDetail").textContent = count + (count === 1 ? " file" : " files") +
            " · No total library-size cap · Maximum " + formatBytes(MAX_FILE_BYTES) + " per file";
        $("#liveryStorageBar").style.width = "0%";
        $("#liveryStorageState").textContent = githubToken ? "Connected" : "Token required";
        $("#liveryStorageSetup").hidden = false;
        $("#liveryGithubTokenField").hidden = Boolean(githubToken);
        $("#liveryGithubConnect").hidden = Boolean(githubToken);
        $("#liveryGithubDisconnect").hidden = !githubToken;
        $("#liveryUploadButton").disabled = !githubToken || uploading || !aircraft.length;
        $("#liveryGithubSync").disabled = !githubToken || uploading || !pendingRelease || !pendingFiles.length;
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
            const rowStatus = make("div", "livery-row-status");
            rowStatus.hidden = true;
            rowStatus.setAttribute("role", "status");
            rowStatus.setAttribute("aria-live", "polite");
            main.appendChild(rowStatus);
            const actions = make("div", "livery-admin-row-actions");
            const edit = make("button", "admin-button secondary", "Edit");
            edit.type = "button";
            edit.addEventListener("click", () => editLivery(item));
            const remove = make("button", "admin-button danger", "Delete file");
            remove.type = "button";
            remove.addEventListener("click", () => deleteLivery(item, rowStatus, remove));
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
            setStorage(data.storage);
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
        const folderFiles = Array.from($("#liveryUploadFolder").files || []);
        if (folderFiles.length) {
            queue.textContent = "Folder selected (" + folderFiles.length + " files). A full MSFS package must be uploaded as one ZIP so its folders and .cfg / .json files stay together. Compress the package folder and select the ZIP using “Choose livery ZIP / supported files”.";
            $("#liveryUploadButton").disabled = true;
            return;
        }
        if (!files.length) {
            queue.textContent = "No files selected.";
            $("#liveryUploadButton").disabled = !githubToken || uploading || !$("#liveryUploadAircraft").value;
            return;
        }
        const accepted = files.filter(file => allowedFile.test(file.name) && file.size > 0 && file.size <= MAX_FILE_BYTES);
        const rejected = files.length - accepted.length;
        queue.textContent = accepted.length + " supported file(s) selected · " +
            formatBytes(accepted.reduce((sum, file) => sum + file.size, 0)) +
            (rejected ? "\n" + rejected + " unsupported, empty or over-2-GiB file(s) will be skipped." : "") +
            "\n" + accepted.slice(0, 12).map(file => file.name + " · " + formatBytes(file.size)).join("\n") +
            (accepted.length > 12 ? "\n… and " + (accepted.length - 12) + " more" : "");
        $("#liveryUploadButton").disabled = !githubToken || uploading || !accepted.length || !$("#liveryUploadAircraft").value;
    }

    async function githubRequest(path, options = {}) {
        if (!githubToken) throw new Error("Connect your GitHub token before using the livery library.");
        const headers = {
            Accept: "application/vnd.github+json",
            Authorization: "Bearer " + githubToken,
            "X-GitHub-Api-Version": "2022-11-28",
            ...(options.headers || {})
        };
        if (options.body !== undefined) headers["Content-Type"] = "application/json";
        const response = await fetch(GITHUB_API + path, {
            method: options.method || "GET",
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body)
        });
        if (response.status === 204) return null;
        const raw = await response.text();
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw }; }
        if (!response.ok) {
            const error = new Error(data.message || "GitHub API request failed (HTTP " + response.status + ").");
            error.status = response.status;
            throw error;
        }
        return data;
    }

    async function connectGithub() {
        const input = $("#liveryGithubToken");
        const button = $("#liveryGithubConnect");
        const token = String(input.value || "").trim();
        if (!token) return showStatus("#liveryGithubStatus", "Paste your fine-grained GitHub token first.", true);
        button.disabled = true;
        clearStatus("#liveryGithubStatus");
        try {
            githubToken = token;
            const repository = await githubRequest("/repos/" + GITHUB_REPO);
            if (!repository.permissions || !(repository.permissions.push || repository.permissions.admin)) {
                throw new Error("This token can read the repository but cannot write release assets. Grant Contents: Read and write.");
            }
            githubAccount = repository.owner && repository.owner.login ? repository.owner.login : "GitHub";
            input.value = "";
            setStorage(storageSummary);
            showStatus("#liveryGithubStatus", "Connected to " + GITHUB_REPO + ". The token stays in this page's memory only.");
        } catch (error) {
            githubToken = "";
            githubAccount = "";
            setStorage(storageSummary);
            showStatus("#liveryGithubStatus", error.message, true);
        } finally {
            button.disabled = false;
        }
    }

    async function getOrCreateRelease(aircraftId, simulator, aircraftName, selectedFiles = []) {
        const baseTag = "eag-livery-" + aircraftId + "-" + simulator;
        for (let sequence = 1; sequence <= 100; sequence += 1) {
            const tag = baseTag + (sequence === 1 ? "" : "-" + sequence);
            let release = null;
            try {
                release = await githubRequest("/repos/" + GITHUB_REPO + "/releases/tags/" + encodeURIComponent(tag));
            } catch (error) {
                if (error.status !== 404) throw error;
            }
            if (!release) {
                try {
                    release = await githubRequest("/repos/" + GITHUB_REPO + "/releases", {
                        method: "POST",
                        body: {
                            tag_name: tag,
                            name: aircraftName + " — " + simulatorLabel(simulator),
                            body: "Echo Air Group livery collection. Files in this release are managed through the EAG admin dashboard.",
                            target_commitish: "main",
                            draft: false,
                            prerelease: false
                        }
                    });
                } catch (error) {
                    if (error.status !== 422) throw error;
                    release = await githubRequest("/repos/" + GITHUB_REPO + "/releases/tags/" + encodeURIComponent(tag));
                }
            }
            if (!release.id || !release.tag_name || !release.html_url) {
                throw new Error("GitHub did not return a valid release.");
            }
            const existingNames = new Set((Array.isArray(release.assets) ? release.assets : [])
                .map(asset => String(asset.name || "").toLowerCase()));
            const hasDuplicateName = selectedFiles.some(file => existingNames.has(String(file.name || "").toLowerCase()));
            if ((Array.isArray(release.assets) && release.assets.length >= 1000) || hasDuplicateName) continue;
            return release;
        }
        throw new Error("This aircraft and simulator already have too many release files. Contact an EAG administrator.");
    }

    async function prepareReleaseUpload(event) {
        event.preventDefault();
        if (uploading) return;
        clearStatus("#liveryUploadStatus");
        if (!githubToken) return showStatus("#liveryUploadStatus", "Connect GitHub Releases before preparing an upload.", true);
        if ($("#liveryUploadFolder").files && $("#liveryUploadFolder").files.length) {
            return showStatus("#liveryUploadStatus", "A folder cannot be uploaded as one intact MSFS package here. Compress the complete package folder into a ZIP first, then select that ZIP under “Choose livery ZIP / supported files”.", true);
        }
        const files = collectFiles();
        const supported = files.filter(file => allowedFile.test(file.name) && file.size > 0 && file.size <= MAX_FILE_BYTES);
        const skipped = files.length - supported.length;
        const aircraftId = $("#liveryUploadAircraft").value;
        const simulator = $("#liveryUploadSimulator").value;
        const aircraftItem = aircraft.find(item => String(item.id) === String(aircraftId));
        if (!aircraftItem) return showStatus("#liveryUploadStatus", "Choose a valid aircraft block first.", true);
        if (!supported.length) return showStatus("#liveryUploadStatus", "Choose at least one supported file smaller than 2 GiB.", true);
        const duplicateNames = supported.map(file => file.name.toLowerCase()).filter((name, index, list) => list.indexOf(name) !== index);
        if (duplicateNames.length) return showStatus("#liveryUploadStatus", "The selected files contain duplicate filenames. Rename those files first so each release asset has a unique name.", true);

        uploading = true;
        $("#liveryUploadButton").disabled = true;
        $("#liveryGithubSync").disabled = true;
        $("#liveryUploadProgressBar").style.width = "0%";
        try {
            const release = await getOrCreateRelease(aircraftId, simulator, aircraftItem.name, supported);
            pendingRelease = release;
            pendingFiles = supported;
            pendingContext = {
                aircraftId,
                simulator,
                aircraftName: aircraftItem.name,
                multiple: supported.length > 1,
                skipped
            };
            const editUrl = "https://github.com/" + GITHUB_REPO + "/releases/edit/" + encodeURIComponent(release.tag_name);
            const releaseLink = $("#liveryGithubReleaseLink");
            releaseLink.href = editUrl;
            releaseLink.hidden = false;
            $("#liveryGithubSync").disabled = false;
            showStatus("#liveryUploadStatus",
                "Release prepared for " + aircraftItem.name + " (" + simulatorLabel(simulator) + "). " +
                supported.length + " selected file(s) are ready. Open GitHub, add those files, save the release, then return here and import them." +
                (skipped ? " Skipped " + skipped + " unsupported or over-2-GiB file(s)." : ""));
        } catch (error) {
            pendingRelease = null;
            pendingFiles = [];
            pendingContext = null;
            $("#liveryGithubSync").disabled = true;
            showStatus("#liveryUploadStatus", error.message, true);
        } finally {
            uploading = false;
            renderQueue();
        }
    }

    async function syncReleaseAssets() {
        if (uploading) return;
        clearStatus("#liveryUploadStatus");
        if (!githubToken) return showStatus("#liveryUploadStatus", "Reconnect GitHub before importing assets.", true);
        if (!pendingRelease || !pendingFiles.length || !pendingContext) {
            return showStatus("#liveryUploadStatus", "Prepare a release and select its files first.", true);
        }

        uploading = true;
        $("#liveryGithubSync").disabled = true;
        $("#liveryUploadButton").disabled = true;
        $("#liveryUploadProgressBar").style.width = "0%";
        let completed = 0;
        const existingIds = new Set(liveries.map(item => String(item.external_asset_id || "")));
        try {
            const assets = [];
            for (let page = 1; page <= 10; page += 1) {
                const batch = await githubRequest(
                    "/repos/" + GITHUB_REPO + "/releases/" + pendingRelease.id + "/assets?per_page=100&page=" + page
                );
                if (!Array.isArray(batch)) throw new Error("GitHub returned an unexpected release asset list.");
                assets.push(...batch);
                if (batch.length < 100) break;
            }

            const remaining = [];
            for (const file of pendingFiles) {
                const asset = assets.find(item =>
                    String(item.name || "") === file.name &&
                    Number(item.size) === file.size &&
                    String(item.state || "") === "uploaded"
                );
                if (!asset) {
                    remaining.push(file);
                    continue;
                }
                if (existingIds.has(String(asset.id))) {
                    completed += 1;
                    $("#liveryUploadProgressBar").style.width = Math.round(completed / pendingFiles.length * 100) + "%";
                    continue;
                }

                const displayName = !pendingContext.multiple && $("#liveryUploadDisplayName").value.trim()
                    ? $("#liveryUploadDisplayName").value.trim() : filenameTitle(file.name);
                const registration = !pendingContext.multiple && $("#liveryUploadRegistration").value.trim()
                    ? $("#liveryUploadRegistration").value.trim() : findRegistration(file.name);

                try {
                    await request("/admin/liveries", {
                        method: "POST",
                        body: JSON.stringify({
                            aircraftId: pendingContext.aircraftId,
                            simulator: pendingContext.simulator,
                            filename: file.name,
                            displayName: displayName || file.name,
                            registration,
                            description: "",
                            assetId: asset.id,
                            assetUrl: asset.browser_download_url,
                            sizeBytes: asset.size
                        })
                    });
                    existingIds.add(String(asset.id));
                    completed += 1;
                    $("#liveryUploadProgressBar").style.width = Math.round(completed / pendingFiles.length * 100) + "%";
                    showStatus("#liveryUploadStatus", "Imported " + completed + "/" + pendingFiles.length + " file(s) into the EAG library.");
                } catch (error) {
                    remaining.push(file);
                    showStatus("#liveryUploadStatus", "Could not import " + file.name + ": " + error.message, true);
                }
            }

            pendingFiles = remaining;
            if (!pendingFiles.length) {
                $("#liveryUploadFiles").value = "";
                $("#liveryUploadFolder").value = "";
                $("#liveryUploadDisplayName").value = "";
                $("#liveryUploadRegistration").value = "";
                $("#liveryUploadQueue").textContent = "No files selected.";
                $("#liveryGithubReleaseLink").hidden = true;
                $("#liveryGithubSync").disabled = true;
                const skipped = pendingContext.skipped || 0;
                pendingRelease = null;
                pendingContext = null;
                showStatus("#liveryUploadStatus", "Imported " + completed + " livery file(s) successfully." +
                    (skipped ? " Skipped " + skipped + " unsupported or over-2-GiB file(s)." : ""));
            } else {
                const missing = pendingFiles.map(file => file.name).join(", ");
                $("#liveryGithubSync").disabled = false;
                showStatus("#liveryUploadStatus",
                    "Imported " + completed + " file(s). Still waiting for these files on the saved GitHub release: " + missing +
                    ". Upload them on GitHub, save the release, and retry this button.", true);
            }
            await loadLibrary();
        } catch (error) {
            showStatus("#liveryUploadStatus", error.message, true);
        } finally {
            uploading = false;
            renderQueue();
            $("#liveryGithubSync").disabled = !pendingRelease || !pendingFiles.length || !githubToken;
        }
    }

    async function loadExistingReleaseAssets() {
        clearStatus("#liveryExistingReleaseStatus");
        if (!githubToken) return showStatus("#liveryExistingReleaseStatus", "Connect GitHub Releases first.", true);

        const loadButton = $("#liveryExistingReleaseLoad");
        const select = $("#liveryExistingReleaseAsset");
        const importButton = $("#liveryExistingReleaseImport");
        loadButton.disabled = true;
        importButton.disabled = true;
        select.disabled = true;
        selectedImportRelease = null;
        selectedImportAssets = [];
        selectedImportAssetReleases = new Map();
        select.replaceChildren(new Option("Loading all GitHub releases…", ""));

        try {
            const releases = [];
            for (let page = 1; page <= 100; page += 1) {
                const batch = await githubRequest(
                    "/repos/" + GITHUB_REPO + "/releases?per_page=100&page=" + page
                );
                if (!Array.isArray(batch)) throw new Error("GitHub returned an unexpected release list.");
                releases.push(...batch);
                if (batch.length < 100) break;
                if (page === 100) throw new Error("The repository has more than 10,000 releases. The asset list was not loaded to avoid showing an incomplete result.");
            }

            const alreadyImported = new Set(liveries.map(item => String(item.external_asset_id || "")));
            const releaseGroups = releases.map(release => ({
                release,
                assets: (Array.isArray(release.assets) ? release.assets : []).filter(asset =>
                    String(asset.state || "") === "uploaded" &&
                    Number(asset.size) > 0 &&
                    allowedFile.test(String(asset.name || ""))
                )
            })).filter(group => group.assets.length > 0);

            const assetCount = releaseGroups.reduce((total, group) => total + group.assets.length, 0);
            selectedImportAssets = releaseGroups.flatMap(group => group.assets);
            select.replaceChildren();

            if (!assetCount) {
                select.appendChild(new Option("No supported uploaded assets found", ""));
                showStatus("#liveryExistingReleaseStatus",
                    "Checked " + releases.length + " release(s), but found no uploaded files with a supported livery format.", true);
                return;
            }

            select.appendChild(new Option("Choose an asset from any release", ""));
            releaseGroups.forEach(group => {
                const release = group.release;
                const heading = (release.name || release.tag_name || "Untitled release") + " · " + release.tag_name;
                const optionGroup = document.createElement("optgroup");
                optionGroup.label = heading;

                group.assets.forEach(asset => {
                    const id = String(asset.id);
                    selectedImportAssetReleases.set(id, release);
                    const importedLabel = alreadyImported.has(id) ? " · already imported" : "";
                    optionGroup.appendChild(new Option(
                        asset.name + " · " + formatBytes(asset.size) + importedLabel,
                        id
                    ));
                });
                select.appendChild(optionGroup);
            });

            select.disabled = false;
            if (assetCount === 1) select.value = String(selectedImportAssets[0].id);
            selectedImportRelease = selectedImportAssetReleases.get(select.value) || null;
            importButton.disabled = !select.value || !selectedImportRelease;

            showStatus("#liveryExistingReleaseStatus",
                "Loaded " + assetCount + " uploaded asset(s) across " + releaseGroups.length +
                " release(s) (" + releases.length + " release(s) checked). Choose a file from the grouped list and click Import selected asset.");
        } catch (error) {
            select.replaceChildren(new Option("Could not load release assets", ""));
            showStatus("#liveryExistingReleaseStatus", error.message, true);
        } finally {
            loadButton.disabled = false;
            importButton.disabled = !select.value || !selectedImportAssetReleases.has(select.value);
        }
    }

    async function importExistingReleaseAsset() {
        clearStatus("#liveryExistingReleaseStatus");
        if (!githubToken) return showStatus("#liveryExistingReleaseStatus", "Connect GitHub Releases first.", true);
        const assetId = $("#liveryExistingReleaseAsset").value;
        const asset = selectedImportAssets.find(item => String(item.id) === assetId);
        const release = selectedImportAssetReleases.get(assetId);
        if (!asset || !release) return showStatus("#liveryExistingReleaseStatus", "Choose an uploaded release asset first.", true);
        selectedImportRelease = release;

        const aircraftId = $("#liveryUploadAircraft").value;
        const simulator = $("#liveryUploadSimulator").value;
        const aircraftItem = aircraft.find(item => String(item.id) === String(aircraftId));
        if (!aircraftItem) return showStatus("#liveryExistingReleaseStatus", "Choose or create an aircraft block first.", true);
        if (liveries.some(item => String(item.external_asset_id || "") === String(asset.id))) {
            return showStatus("#liveryExistingReleaseStatus", "This GitHub asset is already in the livery library.", true);
        }

        const button = $("#liveryExistingReleaseImport");
        const progress = $("#liveryUploadProgressBar");
        button.disabled = true;
        $("#liveryExistingReleaseLoad").disabled = true;
        progress.style.width = "15%";
        showStatus("#liveryExistingReleaseStatus", "Release asset found. Adding its metadata to the EAG library…");
        try {
            const displayName = $("#liveryUploadDisplayName").value.trim() || filenameTitle(asset.name);
            const registration = $("#liveryUploadRegistration").value.trim() || findRegistration(asset.name);
            progress.style.width = "55%";
            await request("/admin/liveries", {
                method: "POST",
                body: JSON.stringify({
                    aircraftId,
                    simulator,
                    filename: asset.name,
                    displayName: displayName || asset.name,
                    registration,
                    description: "",
                    assetId: asset.id,
                    assetUrl: asset.browser_download_url,
                    sizeBytes: asset.size
                })
            });
            progress.style.width = "100%";
            await loadLibrary();
            showStatus("#liveryExistingReleaseStatus",
                "Imported “" + asset.name + "” from “" + (release.name || release.tag_name) +
                "” (" + formatBytes(asset.size) + ") into " + aircraftItem.name +
                " · " + simulatorLabel(simulator) + ". It is now listed in the library.");
            const selectedOption = selectOptionByValue($("#liveryExistingReleaseAsset"), assetId);
            if (selectedOption) selectedOption.textContent += " · imported";
        } catch (error) {
            progress.style.width = "0%";
            showStatus("#liveryExistingReleaseStatus", error.message, true);
        } finally {
            button.disabled = false;
            $("#liveryExistingReleaseLoad").disabled = false;
        }
    }

    function selectOptionByValue(select, value) {
        return Array.from(select.options || []).find(option => option.value === String(value)) || null;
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
    function setLiveryRowStatus(node, message, isError = false) {
        if (!node) return;
        node.textContent = message;
        node.hidden = false;
        node.classList.toggle("error", isError);
    }

    async function deleteLivery(item, rowStatus, button) {
        const assetId = String(item.external_asset_id || "").trim();
        if (assetId && !githubToken) {
            setLiveryRowStatus(rowStatus,
                "Connect GitHub Releases first. The library record and GitHub file are unchanged.",
                true);
            $("#liveryStorageSetup").scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }
        if (!window.confirm("Permanently delete “" + item.display_name + "” and its GitHub Release asset? This cannot be undone.")) return;

        const originalLabel = button ? button.textContent : "Delete file";
        let githubAssetRemoved = !assetId;
        if (button) {
            button.disabled = true;
            button.textContent = "Deleting…";
        }
        setLiveryRowStatus(rowStatus, assetId
            ? "Removing the GitHub Release file and library entry…"
            : "Removing the library entry…");

        try {
            if (assetId) {
                try {
                    await githubRequest("/repos/" + GITHUB_REPO + "/releases/assets/" + encodeURIComponent(assetId), {
                        method: "DELETE"
                    });
                    githubAssetRemoved = true;
                } catch (error) {
                    if (error.status === 404) {
                        // The release file may already have been removed manually on GitHub.
                        githubAssetRemoved = true;
                    } else if (error.status === 401) {
                        githubToken = "";
                        githubAccount = "";
                        setStorage(storageSummary);
                        throw new Error("GitHub rejected the token (401). Reconnect GitHub and try again. No library entry was deleted.");
                    } else if (error.status === 403) {
                        const detail = error.message || "GitHub denied the delete request.";
                        throw new Error("GitHub refused to delete this release file (403): " + detail +
                            " Check that the token has Contents: Read and write for echoairgroup/Echo-Air-Group. The library entry is still intact.");
                    } else {
                        throw new Error("GitHub could not delete the release file" +
                            (error.status ? " (HTTP " + error.status + ")" : "") + ": " +
                            (error.message || "unknown GitHub error") + ". The library entry is still intact.");
                    }
                }
            }

            try {
                // Use a query parameter: some HTTP clients/proxies discard bodies on DELETE.
                await request("/admin/liveries/" + encodeURIComponent(item.id) +
                    "?githubAssetDeleted=" + (githubAssetRemoved ? "true" : "false"), {
                        method: "DELETE"
                    });
            } catch (error) {
                if (githubAssetRemoved && assetId) {
                    throw new Error("The GitHub file is deleted, but the website could not remove its library entry: " +
                        error.message + ". Press Delete again; the missing GitHub asset is safely treated as already removed.");
                }
                throw error;
            }

            $("#liveryEditForm").hidden = true;
            await loadLibrary();
            showStatus("#liveryUploadStatus", "Deleted “" + item.display_name +
                "” from GitHub Releases and the public livery library.");
        } catch (error) {
            setLiveryRowStatus(rowStatus, error.message || "Could not delete this livery.", true);
        } finally {
            if (button && button.isConnected) {
                button.disabled = false;
                button.textContent = originalLabel;
            }
        }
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
    $("#liveryGithubConnect").addEventListener("click", connectGithub);
    $("#liveryGithubToken").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            void connectGithub();
        }
    });
    $("#liveryGithubDisconnect").addEventListener("click", () => {
        githubToken = "";
        githubAccount = "";
        $("#liveryGithubToken").value = "";
        showStatus("#liveryGithubStatus", "GitHub connection cleared from this page.");
        setStorage(storageSummary);
    });
    window.addEventListener("pagehide", () => {
        githubToken = "";
        githubAccount = "";
        pendingRelease = null;
        pendingFiles = [];
        pendingContext = null;
        const input = $("#liveryGithubToken");
        if (input) input.value = "";
    });
    $("#liveryUploadFiles").addEventListener("change", renderQueue);
    $("#liveryUploadFolder").addEventListener("change", renderQueue);
    $("#liveryUploadAircraft").addEventListener("change", renderQueue);
    $("#liveryUploadForm").addEventListener("submit", prepareReleaseUpload);
    $("#liveryGithubSync").addEventListener("click", syncReleaseAssets);
    $("#liveryExistingReleaseLoad").addEventListener("click", loadExistingReleaseAssets);
    $("#liveryExistingReleaseImport").addEventListener("click", importExistingReleaseAsset);
    $("#liveryExistingReleaseAsset").addEventListener("change", () => {
        const assetId = $("#liveryExistingReleaseAsset").value;
        selectedImportRelease = selectedImportAssetReleases.get(assetId) || null;
        $("#liveryExistingReleaseImport").disabled = !assetId || !selectedImportRelease;
    });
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
