# Overview

This is a temporary file sharing server application built with Python Flask and Socket.IO. The application provides real-time file sharing capabilities with user authentication, live updates, and automatic cleanup features. It's designed as a lightweight, temporary solution for sharing files across devices on a local network, with support for both HTTP and HTTPS protocols.

# User Preferences

Preferred communication style: Simple, everyday language.

# System Architecture

## Frontend Architecture
- **Template Engine**: Jinja2 templates with Bootstrap 5 dark theme
- **Real-time Communication**: Socket.IO client for WebSocket connections with fallback to polling
- **UI Framework**: Bootstrap 5 with FontAwesome icons for responsive design
- **Client-side Logic**: Vanilla JavaScript with WebSocket management, automatic reconnection, and real-time UI updates

## Backend Architecture
- **Web Framework**: Flask with Socket.IO for real-time capabilities
- **Session Management**: Flask sessions for user authentication and state management
- **File Handling**: Temporary file storage with automatic cleanup on server shutdown
- **Security**: SSL/TLS support with self-signed certificates for HTTPS
- **Network Configuration**: Multi-interface support (localhost and network access)

## Real-time Features
- **WebSocket Implementation**: Bidirectional communication for live updates
- **Event System**: Real-time notifications for user connections/disconnections, file uploads, and system status
- **Auto-refresh**: Automatic UI updates without page reloads
- **Connection Resilience**: Automatic reconnection with exponential backoff

## User Management
- **Simple Authentication**: Name-based user identification without passwords
- **Session Persistence**: User state maintained across browser sessions
- **Multi-user Support**: Concurrent user access with real-time user list updates

## File Management
- **Temporary Storage**: Files stored in memory or temporary directories
- **Automatic Cleanup**: All files deleted when server stops
- **Progress Tracking**: Real-time upload progress indicators
- **Access Control**: User-scoped file access and management

# External Dependencies

## Core Framework Dependencies
- **Flask**: Web application framework
- **Flask-SocketIO**: Real-time WebSocket communication
- **SSL Module**: HTTPS certificate handling for secure connections

## Frontend Dependencies
- **Bootstrap 5**: CSS framework with dark theme support (CDN)
- **FontAwesome 6**: Icon library for UI enhancement (CDN)
- **Socket.IO Client**: JavaScript library for WebSocket communication

## Development Tools
- **Python Standard Library**: SSL, logging, file operations, and network utilities
- **Browser APIs**: File API for upload handling and progress tracking

## Network Features
- **Local Network Discovery**: Automatic IP detection for network access
- **Port Configuration**: Configurable port binding for different environments
- **Protocol Support**: HTTP and HTTPS with certificate management