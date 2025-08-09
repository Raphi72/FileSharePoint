#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Point d'entrée principal pour le serveur de partage de fichiers temporaire
"""

import webbrowser
import threading
import time
from app import FileShareServer

# Créer le serveur
server = FileShareServer(port=5000, use_https=False)

# Exposer l'app Flask et SocketIO pour Gunicorn
app = server.app
socketio = server.socketio

def open_browser():
    """Ouvre le navigateur avec l'IP du réseau local sur la page de login"""
    # Attendre un peu que le serveur démarre
    time.sleep(2)
    
    # Obtenir l'IP locale
    local_ip = server.get_local_ip()
    url = f"http://{local_ip}:5000/login"
    
    print(f"🌐 Ouverture automatique du navigateur sur la page de login : {url}")
    webbrowser.open(url)

# Lancer uniquement si exécuté directement (pas via Gunicorn)
if __name__ == "__main__":
    # Lancer l'ouverture du navigateur dans un thread séparé
    browser_thread = threading.Thread(target=open_browser, daemon=True)
    browser_thread.start()
    
    # Lancer le serveur
    server.run()