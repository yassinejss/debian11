# Architecture
Nginx -> Next.js (:3000) and terminal gateway (:3001). Next.js -> container manager (unix socket, root) -> Docker.
One container per user; 3 GB /root and 5 GB /workspace ext4 images. A systemd timer calls the supervisor.
