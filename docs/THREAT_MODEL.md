# Threat model
- Next.js compromised: acts as users who log in or are active meanwhile (sees their passwords and cookies), including their commands, processes and terminals. Admin sessions can stop or remove containers. Full database access. Cannot open inactive users' containers.
- Gateway compromised: hijacks terminals of users who connect while compromised. It is firewalled from container ports and reaches terminals only through the manager.
- Manager compromised: root on the host.
- Not covered: kernel or container escape; tampered database when pin-users runs.
Untested on a real host: firewall rules, socket permissions, quotas, reboot recovery.
