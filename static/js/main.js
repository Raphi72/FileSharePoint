// Gestion des WebSockets et de l'interface temps réel
class FileShareClient {
    constructor() {
        this.socket = null;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 1000;
        this.pingInterval = null;
        this.selectedFiles = new Set();
        this.searchTimeout = null;
        this.currentFiles = [];
        
        this.init();
    }
    
    init() {
        this.initializeSocket();
        this.setupEventListeners();
        this.startPingInterval();
    }
    
    initializeSocket() {
        this.socket = io({
            transports: ['websocket', 'polling'],
            upgrade: true,
            rememberUpgrade: true
        });
        
        this.socket.on('connect', () => {
            console.log('WebSocket connecté');
            this.updateConnectionStatus(true);
            this.reconnectAttempts = 0;
            
            // Envoyer l'authentification si l'utilisateur est connecté
            this.sendAuthentication();
        });
        
        this.socket.on('disconnect', () => {
            console.log('WebSocket déconnecté');
            this.updateConnectionStatus(false);
            this.attemptReconnect();
        });
        
        this.socket.on('connect_error', (error) => {
            console.error('Erreur de connexion WebSocket:', error);
            this.updateConnectionStatus(false);
        });
        
        // Événements métier
        this.socket.on('user_connected', (data) => {
            this.showToast(`${data.username} s'est connecté`, 'success');
            this.updateUsersList(data.users);
        });
        
        this.socket.on('user_disconnected', (data) => {
            // Affichage de la notification de déconnexion
            this.showToast(`${data.username} s'est déconnecté`, 'info');
            
            // Mise à jour de la liste des utilisateurs
            this.updateUsersList(data.users);
            
            // Mise à jour du compteur si fourni par le serveur
            if (data.total_users !== undefined) {
                const usersCount = document.getElementById('users-count');
                if (usersCount) {
                    usersCount.textContent = data.total_users;
                }
            }
        });
        
        this.socket.on('file_uploaded', (data) => {
            this.showToast(`${data.uploader} a uploadé "${data.filename}"`, 'success');
            this.updateFilesList(data.files);
        });
        
        this.socket.on('files_uploaded', (data) => {
            const count = data.files.length;
            this.showToast(`${data.uploader} a uploadé ${count} fichier${count > 1 ? 's' : ''}`, 'success');
            this.updateFilesList(data.all_files);
        });
        
        this.socket.on('file_deleted', (data) => {
            this.showToast(`${data.deleter} a supprimé "${data.filename}"`, 'warning');
            this.updateFilesList(data.files);
        });
        
        this.socket.on('pong', () => {
            // Réponse au ping, connection OK
        });
    }
    
    attemptReconnect() {
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            console.log(`Tentative de reconnexion ${this.reconnectAttempts}/${this.maxReconnectAttempts}`);
            
            setTimeout(() => {
                this.socket.connect();
            }, this.reconnectDelay * this.reconnectAttempts);
        } else {
            console.error('Nombre maximum de tentatives de reconnexion atteint');
            this.showToast('Connexion perdue. Veuillez recharger la page.', 'danger');
        }
    }
    
    startPingInterval() {
        // Ping toutes les 30 secondes pour maintenir la connexion
        this.pingInterval = setInterval(() => {
            if (this.socket && this.socket.connected) {
                this.socket.emit('ping');
            }
        }, 30000);
    }
    
    updateConnectionStatus(connected) {
        const statusElement = document.getElementById('connection-status');
        if (statusElement) {
            if (connected) {
                statusElement.innerHTML = '<i class="fas fa-circle text-success"></i> <small>Connecté</small>';
            } else {
                statusElement.innerHTML = '<i class="fas fa-circle text-danger"></i> <small>Déconnecté</small>';
            }
        }
    }
    
    sendAuthentication() {
        // Vérifier si on est sur la page principale (pas login)
        const usernameElement = document.querySelector('strong');
        if (usernameElement && usernameElement.textContent) {
            const username = usernameElement.textContent;
            if (username && username !== '') {
                console.log('Envoi authentification WebSocket:', username);
                this.socket.emit('authenticate', { username: username });
            }
        }
    }
    
    updateUsersList(users) {
        const usersList = document.getElementById('users-list');
        const noUsers = document.getElementById('no-users');
        const usersCount = document.getElementById('users-count');
        
        if (usersList && usersCount) {
            usersCount.textContent = users.length;
            
            if (users.length === 0) {
                usersList.style.display = 'none';
                if (noUsers) noUsers.style.display = 'block';
            } else {
                usersList.style.display = 'flex';
                if (noUsers) noUsers.style.display = 'none';
                
                usersList.innerHTML = users.map(user => `
                    <span class="badge bg-primary rounded-pill">
                        <i class="fas fa-user me-1"></i>
                        ${this.escapeHtml(user.name)}
                    </span>
                `).join('');
            }
        }
    }
    
    updateFilesList(files) {
        const filesList = document.getElementById('files-list');
        const filesCount = document.getElementById('files-count');
        
        this.currentFiles = files; // Sauvegarder pour les opérations futures
        
        // Calculer la taille totale des fichiers
        this.updateTotalSize(files);
        
        if (filesList && filesCount) {
            filesCount.textContent = files.length;
            
            if (files.length === 0) {
                filesList.innerHTML = `
                    <div id="no-files" class="text-center py-5">
                        <i class="fas fa-folder-open fa-3x text-muted mb-3"></i>
                        <h5 class="text-muted">Aucun fichier partagé</h5>
                        <p class="text-muted">Uploadez le premier fichier pour commencer le partage!</p>
                    </div>
                `;
            } else {
                const getFileIcon = (fileType) => {
                    const iconMap = {
                        'image': 'fas fa-image text-success',
                        'video': 'fas fa-video text-info', 
                        'audio': 'fas fa-music text-warning',
                        'pdf': 'fas fa-file-pdf text-danger',
                        'document': 'fas fa-file-word text-primary',
                        'archive': 'fas fa-file-archive text-warning'
                    };
                    return iconMap[fileType] || 'fas fa-file text-muted';
                };
                
                filesList.innerHTML = `
                    <div class="table-responsive">
                        <table class="table table-hover">
                            <thead>
                                <tr>
                                    <th width="40">
                                        <input type="checkbox" id="select-all-checkbox" class="form-check-input">
                                    </th>
                                    <th><i class="fas fa-file me-1"></i> Fichier</th>
                                    <th><i class="fas fa-weight me-1"></i> Taille</th>
                                    <th><i class="fas fa-user me-1"></i> Propriétaire</th>
                                    <th><i class="fas fa-clock me-1"></i> Modifié</th>
                                    <th><i class="fas fa-cogs me-1"></i> Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${files.map(file => `
                                    <tr>
                                        <td>
                                            <input type="checkbox" class="form-check-input file-checkbox" 
                                                   value="${this.escapeHtml(file.name)}">
                                        </td>
                                        <td>
                                            <div class="d-flex align-items-center">
                                                ${file.is_previewable ? `
                                                    <img src="/preview/${encodeURIComponent(file.name)}" 
                                                         class="file-preview me-2" alt="Prévisualisation"
                                                         style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px;"
                                                         onerror="this.style.display='none'; this.nextElementSibling.style.display='inline';">
                                                    <i class="fas fa-image me-2 text-muted" style="display: none;"></i>
                                                ` : `
                                                    <i class="${getFileIcon(file.type)} me-2"></i>
                                                `}
                                                <div>
                                                    <div class="fw-medium">${this.escapeHtml(file.name)}</div>
                                                    ${file.is_previewable ? `<small class="text-muted">${file.type ? file.type.charAt(0).toUpperCase() + file.type.slice(1) : ''}</small>` : ''}
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <span class="badge bg-secondary">
                                                ${(file.size / 1024 / 1024).toFixed(1)} MB
                                            </span>
                                        </td>
                                        <td>
                                            <span class="badge bg-primary">${this.escapeHtml(file.owner)}</span>
                                        </td>
                                        <td>${file.modified}</td>
                                        <td>
                                            <div class="btn-group btn-group-sm">
                                                ${file.is_previewable ? `
                                                    <button class="btn btn-outline-info preview-btn" 
                                                            data-filename="${this.escapeHtml(file.name)}" title="Prévisualiser">
                                                        <i class="fas fa-eye"></i>
                                                    </button>
                                                ` : ''}
                                                <a href="/download/${encodeURIComponent(file.name)}" 
                                                   class="btn btn-outline-success" title="Télécharger">
                                                    <i class="fas fa-download"></i>
                                                </a>
                                                ${file.owner === window.currentUser ? `
                                                    <button class="btn btn-outline-danger delete-btn" 
                                                            data-filename="${this.escapeHtml(file.name)}" title="Supprimer">
                                                        <i class="fas fa-trash"></i>
                                                    </button>
                                                ` : ''}
                                            </div>
                                        </td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                `;
                
                // Réattacher tous les événements
                this.attachDeleteEvents();
                this.attachFileEvents();
                this.updateFileSelection(); // Mettre à jour l'état des sélections
            }
        }
    }
    
    setupEventListeners() {
        // Upload form
        const uploadForm = document.getElementById('upload-form');
        const fileInput = document.getElementById('file-input');
        
        if (uploadForm) {
            uploadForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.handleFileUpload();
            });
        }
        
        // File input change event for multiple files display
        if (fileInput) {
            fileInput.addEventListener('change', (e) => {
                this.updateSelectedFilesDisplay(e.target.files);
            });
        }
        
        // Search functionality
        const searchInput = document.getElementById('search-input');
        const clearSearch = document.getElementById('clear-search');
        
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                clearTimeout(this.searchTimeout);
                this.searchTimeout = setTimeout(() => {
                    this.performSearch(e.target.value);
                }, 300);
            });
        }
        
        if (clearSearch) {
            clearSearch.addEventListener('click', () => {
                searchInput.value = '';
                this.clearSearch();
            });
        }
        
        // Selection buttons
        const selectAllBtn = document.getElementById('select-all-btn');
        const downloadSelectedBtn = document.getElementById('download-selected-btn');
        
        if (selectAllBtn) {
            selectAllBtn.addEventListener('click', () => this.toggleSelectAll());
        }
        
        if (downloadSelectedBtn) {
            downloadSelectedBtn.addEventListener('click', () => this.downloadSelected());
        }
        
        // Initial events
        this.attachDeleteEvents();
        this.attachFileEvents();
    }
    
    attachDeleteEvents() {
        const deleteButtons = document.querySelectorAll('.delete-btn');
        deleteButtons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                const filename = e.currentTarget.dataset.filename;
                this.handleFileDelete(filename);
            });
        });
    }
    
    updateSelectedFilesDisplay(files) {
        const selectedFilesDiv = document.getElementById('selected-files');
        if (!selectedFilesDiv) return;
        
        if (files.length === 0) {
            selectedFilesDiv.style.display = 'none';
            return;
        }
        
        // Calculer la taille totale des fichiers sélectionnés
        const totalSize = Array.from(files).reduce((total, file) => total + file.size, 0);
        const totalSizeMB = (totalSize / 1024 / 1024).toFixed(1);
        
        selectedFilesDiv.style.display = 'block';
        selectedFilesDiv.innerHTML = `
            <div class="small text-muted mb-2">
                <i class="fas fa-files me-1"></i>
                ${files.length} fichier${files.length > 1 ? 's' : ''} sélectionné${files.length > 1 ? 's' : ''}:
                <span class="badge bg-info ms-2">
                    <i class="fas fa-weight me-1"></i>
                    Taille totale: ${totalSizeMB} MB
                </span>
            </div>
            <div class="d-flex flex-wrap gap-1">
                ${Array.from(files).map(file => `
                    <span class="badge bg-secondary">
                        ${file.name}
                        <small>(${(file.size / 1024 / 1024).toFixed(1)} MB)</small>
                    </span>
                `).join('')}
            </div>
        `;
    }
    
    async handleFileUpload() {
        const fileInput = document.getElementById('file-input');
        const uploadBtn = document.getElementById('upload-btn');
        const progressContainer = document.getElementById('upload-progress');
        const progressBar = document.getElementById('progress-bar');
        const progressPercent = document.getElementById('upload-percent');
        
        if (!fileInput.files.length) {
            this.showToast('Veuillez sélectionner au moins un fichier', 'warning');
            return;
        }
        
        const files = Array.from(fileInput.files);
        const formData = new FormData();
        
        // Ajouter tous les fichiers
        files.forEach(file => {
            formData.append('files', file);
        });
        
        // Interface upload
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i> Upload...';
        progressContainer.style.display = 'block';
        
        // Mise à jour compteur uploads actifs
        this.updateActiveUploads(files.length);
        
        try {
            const xhr = new XMLHttpRequest();
            
            xhr.upload.addEventListener('progress', (e) => {
                if (e.lengthComputable) {
                    const percent = Math.round((e.loaded / e.total) * 100);
                    progressBar.style.width = percent + '%';
                    progressPercent.textContent = percent + '%';
                }
            });
            
            xhr.addEventListener('load', () => {
                if (xhr.status === 200) {
                    const response = JSON.parse(xhr.responseText);
                    if (response.success) {
                        const count = response.uploaded;
                        this.showToast(`${count} fichier${count > 1 ? 's' : ''} uploadé${count > 1 ? 's' : ''} avec succès!`, 'success');
                        fileInput.value = '';
                        this.updateSelectedFilesDisplay([]);
                        
                        if (response.errors && response.errors.length > 0) {
                            this.showToast(`Quelques erreurs: ${response.errors.join(', ')}`, 'warning');
                        }
                    } else {
                        this.showToast(response.error || 'Erreur lors de l\'upload', 'danger');
                    }
                } else {
                    const response = JSON.parse(xhr.responseText);
                    this.showToast(response.error || 'Erreur lors de l\'upload', 'danger');
                }
                
                this.resetUploadInterface();
            });
            
            xhr.addEventListener('error', () => {
                this.showToast('Erreur réseau lors de l\'upload', 'danger');
                this.resetUploadInterface();
            });
            
            xhr.open('POST', '/upload');
            xhr.send(formData);
            
        } catch (error) {
            console.error('Erreur upload:', error);
            this.showToast('Erreur lors de l\'upload', 'danger');
            this.resetUploadInterface();
        }
    }
    
    resetUploadInterface() {
        const uploadBtn = document.getElementById('upload-btn');
        const progressContainer = document.getElementById('upload-progress');
        const progressBar = document.getElementById('progress-bar');
        const progressPercent = document.getElementById('upload-percent');
        
        uploadBtn.disabled = false;
        uploadBtn.innerHTML = '<i class="fas fa-upload me-1"></i> Uploader';
        progressContainer.style.display = 'none';
        progressBar.style.width = '0%';
        progressPercent.textContent = '0%';
        
        this.updateActiveUploads(-this.selectedFiles.size || -1);
    }
    
    // Nouvelles fonctionnalités de sélection
    attachFileEvents() {
        // Checkboxes individuelles
        document.addEventListener('change', (e) => {
            if (e.target.classList.contains('file-checkbox')) {
                this.updateFileSelection();
            }
        });
        
        // Checkbox "Tout sélectionner"
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        if (selectAllCheckbox) {
            selectAllCheckbox.addEventListener('change', (e) => {
                this.setAllFilesSelected(e.target.checked);
            });
        }
        
        // Boutons de prévisualisation
        document.addEventListener('click', (e) => {
            if (e.target.closest('.preview-btn')) {
                const filename = e.target.closest('.preview-btn').dataset.filename;
                this.showPreview(filename);
            }
        });
    }
    
    updateFileSelection() {
        const checkboxes = document.querySelectorAll('.file-checkbox');
        const selectedCount = document.querySelectorAll('.file-checkbox:checked').length;
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        const downloadBtn = document.getElementById('download-selected-btn');
        const selectedCountSpan = document.getElementById('selected-count');
        
        // Mise à jour du bouton de téléchargement
        if (selectedCount > 0) {
            downloadBtn.style.display = 'inline-block';
            selectedCountSpan.textContent = selectedCount;
        } else {
            downloadBtn.style.display = 'none';
        }
        
        // Mise à jour de la checkbox "Tout sélectionner"
        if (selectAllCheckbox) {
            if (selectedCount === 0) {
                selectAllCheckbox.indeterminate = false;
                selectAllCheckbox.checked = false;
            } else if (selectedCount === checkboxes.length) {
                selectAllCheckbox.indeterminate = false;
                selectAllCheckbox.checked = true;
            } else {
                selectAllCheckbox.indeterminate = true;
            }
        }
        
        // Mise à jour de l'ensemble des fichiers sélectionnés
        this.selectedFiles.clear();
        document.querySelectorAll('.file-checkbox:checked').forEach(checkbox => {
            this.selectedFiles.add(checkbox.value);
        });
    }
    
    toggleSelectAll() {
        const checkboxes = document.querySelectorAll('.file-checkbox');
        const allSelected = Array.from(checkboxes).every(cb => cb.checked);
        this.setAllFilesSelected(!allSelected);
    }
    
    setAllFilesSelected(selected) {
        const checkboxes = document.querySelectorAll('.file-checkbox');
        checkboxes.forEach(checkbox => {
            checkbox.checked = selected;
        });
        this.updateFileSelection();
    }
    
    async downloadSelected() {
        if (this.selectedFiles.size === 0) {
            this.showToast('Aucun fichier sélectionné', 'warning');
            return;
        }
        
        try {
            const response = await fetch('/download_multiple', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    files: Array.from(this.selectedFiles)
                })
            });
            
            if (response.ok) {
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                // Générer un nom avec date et heure (format: YYYYMMDD_HHMMSS)
                const now = new Date();
                const dateStr = now.getFullYear().toString() + 
                               (now.getMonth() + 1).toString().padStart(2, '0') + 
                               now.getDate().toString().padStart(2, '0') + '_' +
                               now.getHours().toString().padStart(2, '0') + 
                               now.getMinutes().toString().padStart(2, '0') + 
                               now.getSeconds().toString().padStart(2, '0');
                a.download = `fichiers_partages_${dateStr}.zip`;
                document.body.appendChild(a);
                a.click();
                window.URL.revokeObjectURL(url);
                document.body.removeChild(a);
                
                this.showToast(`${this.selectedFiles.size} fichiers téléchargés`, 'success');
            } else {
                const error = await response.json();
                this.showToast(error.error || 'Erreur lors du téléchargement', 'danger');
            }
        } catch (error) {
            console.error('Erreur téléchargement multiple:', error);
            this.showToast('Erreur lors du téléchargement', 'danger');
        }
    }
    
    // Fonctionnalité de recherche
    async performSearch(query) {
        if (!query.trim()) {
            this.clearSearch();
            return;
        }
        
        try {
            const response = await fetch(`/search?q=${encodeURIComponent(query)}`);
            const data = await response.json();
            
            if (response.ok) {
                this.updateFilesList(data.files);
            } else {
                console.error('Erreur recherche:', data.error);
            }
        } catch (error) {
            console.error('Erreur recherche:', error);
        }
    }
    
    clearSearch() {
        // Recharger tous les fichiers
        this.loadAllFiles();
    }
    
    async loadAllFiles() {
        try {
            const response = await fetch('/api/files');
            const data = await response.json();
            
            if (response.ok) {
                this.updateFilesList(data.files);
            }
        } catch (error) {
            console.error('Erreur chargement fichiers:', error);
        }
    }
    
    // Prévisualisation
    showPreview(filename) {
        const modal = new bootstrap.Modal(document.getElementById('previewModal'));
        const modalTitle = document.getElementById('previewModalTitle');
        const previewContent = document.getElementById('preview-content');
        const downloadBtn = document.getElementById('preview-download-btn');
        
        modalTitle.textContent = `Prévisualisation - ${filename}`;
        downloadBtn.href = `/download/${encodeURIComponent(filename)}`;
        
        // Déterminer le type de fichier
        const fileExtension = filename.toLowerCase().split('.').pop();
        const isImage = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(fileExtension);
        const isVideo = ['mp4', 'webm', 'ogg', 'mov', 'avi'].includes(fileExtension);
        
        if (isImage) {
            previewContent.innerHTML = `
                <img src="/preview/${encodeURIComponent(filename)}" 
                     class="img-fluid" 
                     alt="${filename}"
                     style="max-height: 70vh;">
            `;
        } else if (isVideo) {
            previewContent.innerHTML = `
                <video controls class="w-100" style="max-height: 70vh;">
                    <source src="/preview/${encodeURIComponent(filename)}" type="video/${fileExtension}">
                    Votre navigateur ne supporte pas la lecture vidéo.
                </video>
            `;
        } else {
            previewContent.innerHTML = `
                <div class="text-center py-4">
                    <i class="fas fa-file fa-3x text-muted mb-3"></i>
                    <p class="text-muted">Prévisualisation non disponible pour ce type de fichier</p>
                </div>
            `;
        }
        
        modal.show();
    }
    
    updateTotalSize(files) {
        const totalSizeElement = document.getElementById('total-size');
        if (totalSizeElement) {
            const totalSize = files.reduce((total, file) => total + file.size, 0);
            const totalSizeMB = (totalSize / 1024 / 1024).toFixed(1);
            totalSizeElement.textContent = `${totalSizeMB} MB`;
        }
    }
    
    updateActiveUploads(delta) {
        const activeUploadsElement = document.getElementById('active-uploads');
        if (activeUploadsElement) {
            const current = parseInt(activeUploadsElement.textContent) || 0;
            const newCount = Math.max(0, current + delta);
            activeUploadsElement.textContent = newCount;
        }
    }
    
    async handleFileDelete(filename) {
        if (!confirm(`Êtes-vous sûr de vouloir supprimer "${filename}" ?`)) {
            return;
        }
        
        try {
            const response = await fetch(`/delete/${encodeURIComponent(filename)}`, {
                method: 'POST'
            });
            
            const data = await response.json();
            
            if (data.success) {
                this.showToast(`Fichier "${filename}" supprimé`, 'success');
            } else {
                this.showToast(data.error || 'Erreur lors de la suppression', 'danger');
            }
            
        } catch (error) {
            console.error('Erreur suppression:', error);
            this.showToast('Erreur lors de la suppression', 'danger');
        }
    }
    
    playNotificationSound() {
        try {
            const audio = new Audio('/static/notifcation_sound.mp3');
            audio.volume = 0.5; // Volume à 50%
            audio.play().catch(error => {
                console.log('Erreur lecture audio:', error);
            });
        } catch (error) {
            console.log('Erreur création audio:', error);
        }
    }
    
    showToast(message, type = 'info') {
        const toastContainer = document.getElementById('toast-container');
        if (!toastContainer) return;
        
        // Jouer le son de notification
        this.playNotificationSound();
        
        const toastId = 'toast-' + Date.now();
        const iconMap = {
            success: 'fas fa-check-circle',
            danger: 'fas fa-exclamation-triangle',
            warning: 'fas fa-exclamation-circle',
            info: 'fas fa-info-circle'
        };
        
        const toastHtml = `
            <div class="toast" id="${toastId}" role="alert">
                <div class="toast-header">
                    <i class="${iconMap[type] || iconMap.info} me-2 text-${type}"></i>
                    <strong class="me-auto">Notification</strong>
                    <small>maintenant</small>
                    <button type="button" class="btn-close" data-bs-dismiss="toast"></button>
                </div>
                <div class="toast-body">
                    ${this.escapeHtml(message)}
                </div>
            </div>
        `;
        
        toastContainer.insertAdjacentHTML('beforeend', toastHtml);
        
        const toastElement = document.getElementById(toastId);
        const toast = new bootstrap.Toast(toastElement, {
            autohide: true,
            delay: 5000
        });
        
        toast.show();
        
        // Nettoyer après disparition
        toastElement.addEventListener('hidden.bs.toast', () => {
            toastElement.remove();
        });
    }
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
    
    destroy() {
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
        }
        if (this.socket) {
            this.socket.disconnect();
        }
    }
}

// Initialisation
let fileShareClient;

document.addEventListener('DOMContentLoaded', () => {
    // Récupérer le nom d'utilisateur depuis le template
    const usernameElement = document.querySelector('strong');
    if (usernameElement) {
        window.currentUser = usernameElement.textContent.trim();
    }
    
    fileShareClient = new FileShareClient();
    
    // Initialiser la taille totale avec les fichiers existants
    const filesData = window.filesData || [];
    if (filesData.length > 0) {
        fileShareClient.updateTotalSize(filesData);
    }
});

// Nettoyage à la fermeture
window.addEventListener('beforeunload', () => {
    if (fileShareClient) {
        fileShareClient.destroy();
    }
});
