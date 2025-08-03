// Gestion des WebSockets et de l'interface temps réel
class FileShareClient {
    constructor() {
        this.socket = null;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 1000;
        this.pingInterval = null;
        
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
            this.showToast(`${data.username} s'est déconnecté`, 'info');
            this.updateUsersList(data.users);
        });
        
        this.socket.on('file_uploaded', (data) => {
            this.showToast(`${data.uploader} a uploadé "${data.filename}"`, 'success');
            this.updateFilesList(data.files);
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
                filesList.innerHTML = `
                    <div class="table-responsive">
                        <table class="table table-hover">
                            <thead>
                                <tr>
                                    <th><i class="fas fa-file me-1"></i> Nom</th>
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
                                            <i class="fas fa-file-alt me-2 text-muted"></i>
                                            ${this.escapeHtml(file.name)}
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
                                                <a href="/download/${encodeURIComponent(file.name)}" 
                                                   class="btn btn-outline-success">
                                                    <i class="fas fa-download"></i>
                                                </a>
                                                ${file.owner === window.currentUser ? `
                                                    <button class="btn btn-outline-danger delete-btn" 
                                                            data-filename="${this.escapeHtml(file.name)}">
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
                
                // Réattacher les événements de suppression
                this.attachDeleteEvents();
            }
        }
    }
    
    setupEventListeners() {
        // Upload form
        const uploadForm = document.getElementById('upload-form');
        const fileInput = document.getElementById('file-input');
        const uploadBtn = document.getElementById('upload-btn');
        
        if (uploadForm) {
            uploadForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.handleFileUpload();
            });
        }
        
        // Initial delete buttons
        this.attachDeleteEvents();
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
    
    async handleFileUpload() {
        const fileInput = document.getElementById('file-input');
        const uploadBtn = document.getElementById('upload-btn');
        const progressContainer = document.getElementById('upload-progress');
        const progressBar = document.getElementById('progress-bar');
        const progressPercent = document.getElementById('upload-percent');
        
        if (!fileInput.files.length) {
            this.showToast('Veuillez sélectionner un fichier', 'warning');
            return;
        }
        
        const file = fileInput.files[0];
        const formData = new FormData();
        formData.append('file', file);
        
        // Interface upload
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i> Upload...';
        progressContainer.style.display = 'block';
        
        // Mise à jour compteur uploads actifs
        this.updateActiveUploads(1);
        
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
                        this.showToast(`Fichier "${response.filename}" uploadé avec succès!`, 'success');
                        fileInput.value = '';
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
        
        this.updateActiveUploads(-1);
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
    
    showToast(message, type = 'info') {
        const toastContainer = document.getElementById('toast-container');
        if (!toastContainer) return;
        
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
});

// Nettoyage à la fermeture
window.addEventListener('beforeunload', () => {
    if (fileShareClient) {
        fileShareClient.destroy();
    }
});
