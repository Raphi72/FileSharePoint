#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Point d'entrée principal pour le serveur de partage de fichiers temporaire
"""

from app import FileShareServer

# Créer le serveur
server = FileShareServer(port=5000, use_https=False)

# Exposer l'app Flask et SocketIO pour Gunicorn
app = server.app
socketio = server.socketio

# Lancer uniquement si exécuté directement (pas via Gunicorn)
if __name__ == "__main__":
    server.run()