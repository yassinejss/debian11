# Debian Web Terminal (self-hosted)

Do not merge into a branch Vercel auto-deploys: this code cannot run there.

# Deployment (Ubuntu 24.04, x86_64)
Point DNS A records for both domains at the VPS, then as root in the repo:

    bash scripts/bootstrap-vps.sh app.example.com term.example.com
    install -m 600 deploy/env.example /etc/dwt/env && nano /etc/dwt/env   # reuse existing Turso/session values
    install -m 600 deploy/gateway.env.example /etc/dwt/gateway.env && nano /etc/dwt/gateway.env
    bash scripts/deploy-vps.sh
    certbot --nginx -d app.example.com -d term.example.com
    bash scripts/test-isolation.sh

## Rollback
    systemctl stop dwt-supervisor.timer dwt-app dwt-gateway dwt-manager
    mv /opt/dwt /opt/dwt.bad && mv /opt/dwt.prev /opt/dwt
    cp /opt/dwt/deploy/*.service /opt/dwt/deploy/*.timer /etc/systemd/system/ && systemctl daemon-reload
    systemctl start dwt-manager dwt-app dwt-gateway dwt-supervisor.timer
If the first deployment fails, keep using the Vercel site. Disk images in /var/lib/dwt are never deleted.
The terminal image is not rolled back; rebuild it from the old release if needed.
