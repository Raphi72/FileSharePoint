#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Serveur de partage de fichiers temporaire avec WebSockets
Permet d'uploader et télécharger des fichiers via une interface web
Communications temps réel sans interruption des uploads
"""

import os
import shutil
import tempfile
import socket
import ssl
import json
import time
import mimetypes
import logging
import ipaddress
from datetime import datetime, timedelta
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from flask import Flask, request, render_template, send_file, redirect, url_for, flash, jsonify, session
from flask_socketio import SocketIO, emit, join_room, leave_room
from werkzeug.utils import secure_filename
import threading
import atexit
import signal
import sys
import zipfile
import io
import uuid

class FileShareServer:
    def __init__(self, port=5000, use_https=False):
        self.app = Flask(__name__)
        self.app.secret_key = os.environ.get("SESSION_SECRET", "temporary_secret_key_for_sessions")
        # Configuration des sessions pour qu'elles expirent plus rapidement
        self.app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(hours=1)  # 1 heure max
        self.socketio = SocketIO(
            self.app, 
            cors_allowed_origins="*", 
            async_mode='threading',
            logger=False,
            engineio_logger=False,
            ping_timeout=30,
            ping_interval=10,
            allow_upgrades=False,
            transports=['polling', 'websocket']
        )
        self.port = port
        self.use_https = use_https
        self.upload_folder = tempfile.mkdtemp(prefix='file_share_')
        self.cert_file = None
        self.key_file = None
        self.start_time = datetime.now()
        
        # Gestion des utilisateurs connectés
        self.connected_users = {}  # {session_id: {'name': 'nom', 'last_seen': timestamp, 'socket_id': 'id'}}
        self.file_owners = {}  # {filename: 'nom_utilisateur'}
        self.active_uploads = {}  # {upload_id: {'filename': 'name', 'progress': 0, 'user': 'name'}}
        self.disconnection_history = []  # Historique des déconnexions pour les logs experts
        
        # Configuration des logs
        self.setup_logging()
        
        # Configuration Flask
        self.app.config['UPLOAD_FOLDER'] = self.upload_folder
        self.app.config['MAX_CONTENT_LENGTH'] = 500 * 1024 * 1024  # 500MB max
        
        self.log_info(f"📁 Dossier temporaire créé: {self.upload_folder}")
        
        # Créer certificat SSL si HTTPS activé
        if self.use_https:
            self.create_ssl_certificate()
        
        # Nettoyer à l'arrêt
        atexit.register(self.cleanup)
        signal.signal(signal.SIGINT, self._signal_handler)
        signal.signal(signal.SIGTERM, self._signal_handler)
        
        self.setup_routes()
        self.setup_socketio_events()
        self.setup_error_handlers()
        
        # Thread pour nettoyer les utilisateurs inactifs
        self.cleanup_thread = threading.Thread(target=self.cleanup_inactive_users, daemon=True)
        self.cleanup_thread.start()
    
    def setup_logging(self):
        """Configure le système de logging"""
        self.log_messages = []
        
        logging.basicConfig(
            level=logging.INFO,
            format='%(asctime)s - %(levelname)s - %(message)s',
            handlers=[logging.StreamHandler(sys.stdout)]
        )
        self.logger = logging.getLogger(__name__)
    
    def log_info(self, message):
        """Ajoute un message aux logs"""
        timestamp = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        log_entry = f"[{timestamp}] {message}"
        self.log_messages.append(log_entry)
        print(message)
    
    def get_local_ip(self):
        """Obtient l'adresse IP locale"""
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(("8.8.8.8", 80))
                return s.getsockname()[0]
        except Exception:
            return "127.0.0.1"
    
    def create_ssl_certificate(self):
        """Crée un certificat SSL auto-signé temporaire"""
        try:
            private_key = rsa.generate_private_key(
                public_exponent=65537,
                key_size=2048,
            )
            
            subject = issuer = x509.Name([
                x509.NameAttribute(NameOID.COUNTRY_NAME, "FR"),
                x509.NameAttribute(NameOID.STATE_OR_PROVINCE_NAME, "France"),
                x509.NameAttribute(NameOID.LOCALITY_NAME, "Local"),
                x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Temporary File Share"),
                x509.NameAttribute(NameOID.COMMON_NAME, "localhost"),
            ])
            
            cert = x509.CertificateBuilder().subject_name(
                subject
            ).issuer_name(
                issuer
            ).public_key(
                private_key.public_key()
            ).serial_number(
                x509.random_serial_number()
            ).not_valid_before(
                datetime.utcnow()
            ).not_valid_after(
                datetime.utcnow() + timedelta(days=1)
            ).add_extension(
                x509.SubjectAlternativeName([
                    x509.DNSName("localhost"),
                    x509.DNSName("127.0.0.1"),
                    x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
                    x509.IPAddress(ipaddress.IPv4Address(self.get_local_ip())),
                ]),
                critical=False,
            ).sign(private_key, hashes.SHA256())
            
            self.cert_file = os.path.join(self.upload_folder, 'cert.pem')
            self.key_file = os.path.join(self.upload_folder, 'key.pem')
            
            with open(self.cert_file, 'wb') as f:
                f.write(cert.public_bytes(serialization.Encoding.PEM))
            
            with open(self.key_file, 'wb') as f:
                f.write(private_key.private_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PrivateFormat.PKCS8,
                    encryption_algorithm=serialization.NoEncryption()
                ))
            
            self.log_info("🔒 Certificat SSL auto-signé créé")
            
        except Exception as e:
            self.log_info(f"⚠️ Erreur création certificat SSL: {e}")
            self.use_https = False
    
    def setup_routes(self):
        """Configure les routes Flask"""
        
        @self.app.route('/')
        def index():
            if 'username' not in session:
                return redirect(url_for('login'))
            
            files = self.get_files_info()
            return render_template('index.html', 
                                 username=session['username'],
                                 files=files,
                                 connected_users=list(self.connected_users.values()))
        
        @self.app.route('/login', methods=['GET', 'POST'])
        def login():
            if request.method == 'POST':
                username = request.form.get('username', '').strip()
                if username:
                    session['username'] = username
                    session['user_id'] = str(uuid.uuid4())
                    self.update_user_activity(username)
                    
                    # Émettre la connexion à tous les clients
                    try:
                        self.socketio.emit('user_connected', {
                            'username': username,
                            'users': list(self.connected_users.values())
                        })
                    except Exception as e:
                        self.log_info(f"❌ Erreur notification connexion: {e}")
                    
                    return redirect(url_for('index'))
                else:
                    flash('Veuillez saisir un nom valide', 'error')
            
            return render_template('login.html')
        
        @self.app.route('/logout')
        def logout():
            """Route de déconnexion - Version Expert"""
            username = None
            try:
                if 'username' in session:
                    username = session.get('username')
                    
                    # Déconnecter l'utilisateur (gère l'affichage console et l'historique)
                    disconnect_success = self.disconnect_user(username)
                    
                    if disconnect_success:
                        # Notifier tous les autres clients de la déconnexion
                        self.socketio.emit('user_disconnected', {
                            'username': username,
                            'users': list(self.connected_users.values()),
                            'total_users': len(self.connected_users)
                        })
                    
                # Nettoyer la session complètement
                session.clear()
                response = redirect(url_for('login'))
                response.delete_cookie('session')
                
                return response
                
            except Exception as e:
                print(f"❌ Erreur critique lors de la déconnexion de {username or 'utilisateur inconnu'}: {e}")
                # Forcer le nettoyage en cas d'erreur
                session.clear()
                return redirect(url_for('login'))
        
        @self.app.route('/clear-session')
        def clear_session():
            """Route pour forcer le nettoyage des sessions (debug)"""
            session.clear()
            response = redirect(url_for('login'))
            response.delete_cookie('session')
            return response
        
        @self.app.route('/upload', methods=['POST'])
        def upload_file():
            if 'username' not in session:
                return jsonify({'error': 'Non connecté'}), 401
            
            uploaded_files = []
            errors = []
            
            # Gérer l'upload multiple
            files = request.files.getlist('files')
            if not files or all(f.filename == '' for f in files):
                return jsonify({'error': 'Aucun fichier sélectionné'}), 400
            
            for file in files:
                if file and file.filename and file.filename != '':
                    try:
                        filename = secure_filename(file.filename)
                        if not filename:
                            errors.append(f"Nom invalide: {file.filename}")
                            continue
                        
                        # Éviter les conflits de noms
                        counter = 1
                        original_filename = filename
                        while os.path.exists(os.path.join(self.upload_folder, filename)):
                            name, ext = os.path.splitext(original_filename)
                            filename = f"{name}_{counter}{ext}"
                            counter += 1
                        
                        filepath = os.path.join(self.upload_folder, filename)
                        file.save(filepath)
                        
                        self.file_owners[filename] = session['username']
                        uploaded_files.append(filename)
                        self.log_info(f"📁 {session['username']} a uploadé: {filename}")
                        
                    except Exception as e:
                        # Ignorer les erreurs de connexion interrompue
                        if "ConnectionAbortedError" in str(e) or "WinError 10053" in str(e):
                            self.log_info("ℹ️ Connexion interrompue pendant l'upload (normal)")
                            errors.append(f"Connexion interrompue pour {file.filename}")
                        else:
                            errors.append(f"Erreur {file.filename}: {str(e)}")
            
            if uploaded_files:
                # Notifier tous les clients
                self.socketio.emit('files_uploaded', {
                    'files': uploaded_files,
                    'uploader': session['username'],
                    'all_files': self.get_files_info()
                }, to='main')
                
                result = {'success': True, 'uploaded': len(uploaded_files)}
                if errors:
                    result['errors'] = errors
                return jsonify(result)
            else:
                return jsonify({'error': 'Aucun fichier uploadé', 'details': errors}), 500
        
        @self.app.route('/download/<filename>')
        def download_file(filename):
            if 'username' not in session:
                return redirect(url_for('login'))
            
            try:
                file_path = os.path.join(self.upload_folder, secure_filename(filename))
                if os.path.exists(file_path):
                    self.log_info(f"📥 {session['username']} a téléchargé: {filename}")
                    return send_file(file_path, as_attachment=True, download_name=filename)
                else:
                    flash('Fichier non trouvé', 'error')
                    return redirect(url_for('index'))
            except Exception as e:
                # Gérer spécifiquement les erreurs de connexion interrompue
                if "ConnectionAbortedError" in str(e) or "WinError 10053" in str(e):
                    self.log_info("ℹ️ Connexion interrompue pendant le téléchargement (normal)")
                    return jsonify({'error': 'Connexion interrompue'}), 499
                else:
                    self.log_info(f"❌ Erreur téléchargement {filename}: {e}")
                    flash('Erreur lors du téléchargement', 'error')
                    return redirect(url_for('index'))
        
        @self.app.route('/delete/<filename>', methods=['POST'])
        def delete_file(filename):
            if 'username' not in session:
                return jsonify({'error': 'Non connecté'}), 401
            
            # Vérifier que l'utilisateur peut supprimer ce fichier
            if filename in self.file_owners and self.file_owners[filename] != session['username']:
                return jsonify({'error': 'Vous ne pouvez supprimer que vos propres fichiers'}), 403
            
            try:
                file_path = os.path.join(self.upload_folder, secure_filename(filename))
                if os.path.exists(file_path):
                    os.remove(file_path)
                    if filename in self.file_owners:
                        del self.file_owners[filename]
                    
                    self.log_info(f"🗑️ {session['username']} a supprimé: {filename}")
                    
                    # Notifier tous les clients
                    self.socketio.emit('file_deleted', {
                        'filename': filename,
                        'deleter': session['username'],
                        'files': self.get_files_info()
                    }, to='main')
                    
                    return jsonify({'success': True})
                else:
                    return jsonify({'error': 'Fichier non trouvé'}), 404
            except Exception as e:
                self.log_info(f"❌ Erreur suppression {filename}: {e}")
                return jsonify({'error': 'Erreur lors de la suppression'}), 500
        
        @self.app.route('/download_multiple', methods=['POST'])
        def download_multiple():
            if 'username' not in session:
                return jsonify({'error': 'Non connecté'}), 401
            
            try:
                data = request.get_json()
                filenames = data.get('files', [])
                
                if not filenames:
                    return jsonify({'error': 'Aucun fichier sélectionné'}), 400
                
                # Créer un zip en mémoire
                memory_file = io.BytesIO()
                
                with zipfile.ZipFile(memory_file, 'w', zipfile.ZIP_DEFLATED) as zf:
                    for filename in filenames:
                        file_path = os.path.join(self.upload_folder, secure_filename(filename))
                        if os.path.exists(file_path):
                            zf.write(file_path, filename)
                        else:
                            self.log_info(f"⚠️ Fichier non trouvé pour le zip: {filename}")
                
                memory_file.seek(0)
                
                zip_name = f"fichiers_partages_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"
                self.log_info(f"📦 {session['username']} a téléchargé {len(filenames)} fichiers en ZIP")
                
                return send_file(
                    memory_file,
                    mimetype='application/zip',
                    as_attachment=True,
                    download_name=zip_name
                )
                
            except Exception as e:
                # Ignorer les erreurs de connexion interrompue
                if "ConnectionAbortedError" in str(e) or "WinError 10053" in str(e):
                    self.log_info("ℹ️ Connexion interrompue par le client (normal)")
                    return jsonify({'error': 'Connexion interrompue'}), 499
                else:
                    self.log_info(f"❌ Erreur téléchargement multiple: {e}")
                    return jsonify({'error': 'Erreur lors de la création du zip'}), 500
        
        @self.app.route('/preview/<filename>')
        def preview_file(filename):
            if 'username' not in session:
                return redirect(url_for('login'))
            
            try:
                file_path = os.path.join(self.upload_folder, secure_filename(filename))
                if os.path.exists(file_path):
                    # Vérifier le type de fichier
                    mimetype, _ = mimetypes.guess_type(file_path)
                    if mimetype and (mimetype.startswith('image/') or mimetype.startswith('video/')):
                        return send_file(file_path, mimetype=mimetype)
                    else:
                        return jsonify({'error': 'Prévisualisation non supportée'}), 400
                else:
                    return jsonify({'error': 'Fichier non trouvé'}), 404
            except Exception as e:
                self.log_info(f"❌ Erreur prévisualisation {filename}: {e}")
                return jsonify({'error': 'Erreur lors de la prévisualisation'}), 500
        
        @self.app.route('/search')
        def search_files():
            if 'username' not in session:
                return jsonify({'error': 'Non connecté'}), 401
            
            query = request.args.get('q', '').strip().lower()
            if not query:
                return jsonify({'files': []})
            
            all_files = self.get_files_info()
            matching_files = [
                file for file in all_files 
                if query in file['name'].lower() or query in file['owner'].lower()
            ]
            
            return jsonify({'files': matching_files})
        
        @self.app.route('/api/files')
        def api_files():
            if 'username' not in session:
                return jsonify({'error': 'Non connecté'}), 401
            
            return jsonify({
                'files': self.get_files_info(),
                'users': list(self.connected_users.values())
            })
    
    def setup_error_handlers(self):
        """Configure les gestionnaires d'erreurs"""
        
        @self.app.errorhandler(404)
        def not_found(error):
            return jsonify({'error': 'Page non trouvée'}), 404
        
        @self.app.errorhandler(500)
        def internal_error(error):
            return jsonify({'error': 'Erreur interne du serveur'}), 500
        
        @self.app.errorhandler(Exception)
        def handle_exception(error):
            # Ignorer les erreurs de connexion interrompue
            if "ConnectionAbortedError" in str(error) or "WinError 10053" in str(error):
                return jsonify({'error': 'Connexion interrompue'}), 499
            else:
                self.log_info(f"❌ Exception non gérée: {error}")
                return jsonify({'error': 'Erreur inattendue'}), 500
    
    def setup_socketio_events(self):
        """Configure les événements WebSocket"""
        
        @self.socketio.on('connect')
        def handle_connect():
            # Connexion WebSocket - pas de log pour éviter les conflits
            return True
        
        @self.socketio.on('disconnect')
        def handle_disconnect():
            # Déconnexion WebSocket - pas de log pour éviter les conflits
            pass
        
        @self.socketio.on('ping')
        def handle_ping():
            # Répondre au ping sans accéder à la session
            emit('pong')
        
        @self.socketio.on('authenticate')
        def handle_authenticate(data):
            """Événement pour authentifier un utilisateur via WebSocket"""
            username = data.get('username')
            if username:
                self.update_user_activity(username)
                join_room('main')
                emit('user_connected', {
                    'username': username,
                    'users': list(self.connected_users.values())
                }, to='main')
    
    def get_files_info(self):
        """Récupère les informations des fichiers avec type et prévisualisation"""
        files = []
        try:
            for filename in os.listdir(self.upload_folder):
                if filename.endswith(('.pem', '.log')):  # Ignorer les fichiers système
                    continue
                
                file_path = os.path.join(self.upload_folder, filename)
                if os.path.isfile(file_path):
                    stat = os.stat(file_path)
                    mimetype, _ = mimetypes.guess_type(file_path)
                    
                    # Déterminer le type de fichier pour l'icône et la prévisualisation
                    file_type = 'other'
                    is_previewable = False
                    
                    if mimetype:
                        if mimetype.startswith('image/'):
                            file_type = 'image'
                            is_previewable = True
                        elif mimetype.startswith('video/'):
                            file_type = 'video'
                            is_previewable = True
                        elif mimetype.startswith('audio/'):
                            file_type = 'audio'
                        elif 'pdf' in mimetype:
                            file_type = 'pdf'
                        elif any(doc_type in mimetype for doc_type in ['word', 'document', 'text']):
                            file_type = 'document'
                        elif 'zip' in mimetype or 'archive' in mimetype:
                            file_type = 'archive'
                    
                    files.append({
                        'name': filename,
                        'size': stat.st_size,
                        'modified': datetime.fromtimestamp(stat.st_mtime).strftime('%H:%M:%S'),
                        'owner': self.file_owners.get(filename, 'Inconnu'),
                        'type': file_type,
                        'mimetype': mimetype or 'application/octet-stream',
                        'is_previewable': is_previewable
                    })
        except Exception as e:
            self.log_info(f"❌ Erreur lecture dossier: {e}")
        
        return sorted(files, key=lambda x: x['modified'], reverse=True)
    
    def update_user_activity(self, username):
        """Met à jour l'activité de l'utilisateur"""
        try:
            # Vérifier si l'utilisateur existe déjà
            user_exists = any(user_data['name'] == username for user_data in self.connected_users.values())
            
            if not user_exists:
                # Créer un ID unique basé sur le nom d'utilisateur
                user_id = f"user_{username}"
                
                # Ajouter le nouvel utilisateur
                self.connected_users[user_id] = {
                    'name': username,
                    'last_seen': time.time()
                }
                self.log_info(f"✅ {username} s'est connecté")
            else:
                # Mettre à jour l'activité
                for user_id, user_data in self.connected_users.items():
                    if user_data['name'] == username:
                        user_data['last_seen'] = time.time()
                        break
                
        except Exception as e:
            self.log_info(f"❌ Erreur connexion {username}: {e}")
    
    def disconnect_user(self, username):
        """Déconnecte un utilisateur par son nom - Version Expert"""
        try:
            # Chercher l'utilisateur à supprimer
            user_id_to_remove = None
            for user_id, user_data in self.connected_users.items():
                if user_data['name'] == username:
                    user_id_to_remove = user_id
                    break
            
            if user_id_to_remove and user_id_to_remove in self.connected_users:
                # Supprimer l'utilisateur
                del self.connected_users[user_id_to_remove]
                
                # Log simple pour la console
                print(f"👋 {username} déconnecté")
                
                # Ajouter à l'historique des déconnexions pour les logs finaux
                self.disconnection_history.append({
                    'username': username,
                    'timestamp': datetime.now(),
                    'remaining_users': len(self.connected_users)
                })
                
                return True
            else:
                return False
        except Exception as e:
            print(f"❌ Erreur déconnexion {username}: {e}")
            return False
    
    def cleanup_inactive_users(self):
        """Nettoie les utilisateurs inactifs"""
        while True:
            time.sleep(30)
            current_time = time.time()
            inactive_users = []
            
            for user_id, user_data in self.connected_users.items():
                if current_time - user_data['last_seen'] > 300:  # 5 minutes
                    inactive_users.append(user_data['name'])  # Utiliser le nom au lieu de l'ID
            
            for username in inactive_users:
                self.disconnect_user(username)
    
    def save_logs_to_file(self):
        """Sauvegarde les logs dans un fichier - Version Expert"""
        try:
            # Créer le dossier log dans le projet
            log_folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "log")
            if not os.path.exists(log_folder):
                os.makedirs(log_folder)
            
            end_time = datetime.now().strftime('%Y%m%d_%H%M%S')
            filename = f"fileshare_log_{end_time}.txt"
            filepath = os.path.join(log_folder, filename)
            
            session_duration = datetime.now() - self.start_time
            total_files = len(self.file_owners)
            current_users = len(self.connected_users)
            
            # Calculer les statistiques de déconnexion
            total_disconnections = len(self.disconnection_history)
            
            with open(filepath, 'w', encoding='utf-8') as f:
                f.write("="*60 + "\n")
                f.write("LOG DU SERVEUR DE PARTAGE TEMPORAIRE - VERSION EXPERT\n")
                f.write("="*60 + "\n")
                f.write(f"Démarrage: {self.start_time.strftime('%Y-%m-%d %H:%M:%S')}\n")
                f.write(f"Arrêt: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n")
                f.write(f"Durée de session: {session_duration}\n")
                f.write(f"Port: {self.port}\n")
                f.write(f"Protocole: {'HTTPS' if self.use_https else 'HTTP'}\n")
                f.write(f"Fichiers uploadés: {total_files}\n")
                f.write(f"Utilisateurs encore connectés: {current_users}\n")
                f.write(f"Total déconnexions: {total_disconnections}\n")
                f.write("="*60 + "\n\n")
                
                # Section des déconnexions
                if self.disconnection_history:
                    f.write("HISTORIQUE DES DÉCONNEXIONS:\n")
                    f.write("-" * 40 + "\n")
                    for disconnect in self.disconnection_history:
                        f.write(f"👋 {disconnect['username']} - {disconnect['timestamp'].strftime('%H:%M:%S')} ")
                        f.write(f"(restait {disconnect['remaining_users']} utilisateur(s))\n")
                    f.write("\n")
                
                # Section des logs généraux
                f.write("LOGS DE SESSION:\n")
                f.write("-" * 40 + "\n")
                for log_message in self.log_messages:
                    f.write(log_message + "\n")
            
            print(f"📄 Logs sauvegardés: {filepath}")
            
        except Exception as e:
            print(f"❌ Erreur sauvegarde logs: {e}")
    
    def _signal_handler(self, signum, frame):
        """Gestionnaire de signaux"""
        self.log_info("\n🛑 Arrêt du serveur demandé")
        self.save_logs_to_file()
        self.cleanup()
        sys.exit(0)
    
    def cleanup(self):
        """Nettoie les ressources temporaires"""
        try:
            if os.path.exists(self.upload_folder):
                shutil.rmtree(self.upload_folder)
                self.log_info(f"🧹 Dossier temporaire supprimé: {self.upload_folder}")
        except Exception as e:
            print(f"❌ Erreur nettoyage: {e}")
    
    def run(self):
        """Lance le serveur"""
        local_ip = self.get_local_ip()
        protocol = "https" if self.use_https else "http"
        
        self.log_info(f"🚀 Serveur démarré sur {protocol}://{local_ip}:{self.port}")
        
        # Configuration pour ignorer les erreurs de connexion interrompue
        import socket
        socket.setdefaulttimeout(30)
        
        # Désactiver les logs Werkzeug pour éviter les conflits
        import logging
        logging.getLogger('werkzeug').setLevel(logging.ERROR)
        logging.getLogger('werkzeug').disabled = True
        
        print("🚀 Serveur de partage de fichiers temporaire avec WebSockets")
        print("=" * 60)
        print(f"📍 Accès local: {protocol}://127.0.0.1:{self.port}")
        print(f"🌐 Accès réseau: {protocol}://{local_ip}:{self.port}")
        print("=" * 60)
        print("📱 Utilisez l'une de ces adresses sur votre smartphone/autres appareils")
        if self.use_https:
            print("🔒 HTTPS activé - acceptez le certificat auto-signé")
        print("👥 Chaque utilisateur doit saisir son nom à la première connexion")
        print("🔄 Interface avec actualisation en temps réel via WebSockets")
        print("⚠️  ATTENTION: Tous les fichiers seront supprimés à l'arrêt!")
        print("📝 Les logs seront sauvegardés dans le dossier 'log' du projet")
        print("🛑 Appuyez sur Ctrl+C pour arrêter le serveur")
        print("=" * 60)
        
        try:
            if self.use_https and self.cert_file and self.key_file:
                self.socketio.run(
                    self.app,
                    host='0.0.0.0',
                    port=self.port,
                    debug=False,
                    certfile=self.cert_file,
                    keyfile=self.key_file,
                    use_reloader=False,
                    log_output=False
                )
            else:
                self.socketio.run(
                    self.app,
                    host='0.0.0.0',
                    port=self.port,
                    debug=False,
                    use_reloader=False,
                    log_output=False,
                    allow_unsafe_werkzeug=True
                )
        except KeyboardInterrupt:
            self.log_info("🛑 Arrêt par Ctrl+C")
            self.save_logs_to_file()
            self.cleanup()
        except Exception as e:
            error_msg = f"❌ Erreur serveur: {e}"
            print(error_msg)
            self.log_info(error_msg)
            self.save_logs_to_file()
            self.cleanup()

if __name__ == '__main__':
    import argparse
    
    parser = argparse.ArgumentParser(description='Serveur de partage temporaire')
    parser.add_argument('--port', type=int, default=5000, help='Port du serveur (défaut: 5000)')
    parser.add_argument('--https', action='store_true', help='Activer HTTPS')
    
    args = parser.parse_args()
    
    server = FileShareServer(port=args.port, use_https=args.https)
    server.run()
