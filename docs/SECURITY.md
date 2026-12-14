# Security
Only the manager touches Docker. A compromised web app can still run commands in any user container.
Known gaps: container writable layer (e.g. apt installs) has no quota; /terminal/ shares the app origin, so code in a container could script the app as that user. Use a separate terminal subdomain before admins or untrusted users rely on it.
