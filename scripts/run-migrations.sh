#!/bin/bash

echo "🔄 RUNNING DATABASE MIGRATIONS"
echo "=============================="

# Get the pod name
POD_NAME=$(kubectl get pods -l app=quirio-backend -o jsonpath='{.items[0].metadata.name}')

echo "1️⃣ Pod found: $POD_NAME"

# Run migrations inside the pod
echo "2️⃣ Running database migrations..."
kubectl exec -it $POD_NAME -c quirio-backend -- npm run migrate

echo "3️⃣ Checking migration status..."
kubectl exec -it $POD_NAME -c quirio-backend -- npm run migrate:status

echo "4️⃣ Restarting app to reinitialize after migrations..."
kubectl rollout restart deployment/quirio-backend-app

echo "5️⃣ Waiting for restart to complete..."
kubectl rollout status deployment/quirio-backend-app

echo "✅ MIGRATIONS COMPLETED!"
echo "🔍 Check logs: kubectl logs -f deployment/quirio-backend-app -c quirio-backend"