#!/bin/bash

echo "🔒 SETTING UP SSL FOR QUIRIO BACKEND (Development)"
echo "================================================"

# Create self-signed certificate for development/testing
echo "1️⃣ Creating self-signed SSL certificate..."
mkdir -p ./ssl-certs

# Generate private key
openssl genrsa -out ./ssl-certs/server.key 2048

# Generate certificate signing request
openssl req -new -key ./ssl-certs/server.key -out ./ssl-certs/server.csr \
  -subj "/C=US/ST=State/L=City/O=Quirio/CN=***REMOVED***"

# Generate self-signed certificate
openssl x509 -req -in ./ssl-certs/server.csr -signkey ./ssl-certs/server.key \
  -out ./ssl-certs/server.crt -days 365 \
  -extensions v3_req -extfile <(cat <<EOF
[v3_req]
keyUsage = keyEncipherment, dataEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names
[alt_names]
IP.1 = ***REMOVED***
DNS.1 = localhost
EOF
)

echo "2️⃣ Creating Kubernetes TLS secret..."
kubectl create secret tls quirio-tls-secret \
  --cert=./ssl-certs/server.crt \
  --key=./ssl-certs/server.key \
  --dry-run=client -o yaml | kubectl apply -f -

echo "3️⃣ SSL certificates created!"
echo "📄 Certificate: ./ssl-certs/server.crt"
echo "🔑 Private Key: ./ssl-certs/server.key"
echo "🔐 Kubernetes Secret: quirio-tls-secret created"

echo ""
echo "⚠️  IMPORTANT: This is a self-signed certificate for development only!"
echo "   For production, use Google-managed certificates or Let's Encrypt"