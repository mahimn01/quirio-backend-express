#!/bin/bash

echo "🔄 RUNNING DATABASE MIGRATIONS VIA KUBERNETES JOB"
echo "==============================================="

# Delete any existing migration job
echo "1️⃣ Cleaning up any previous migration jobs..."
kubectl delete job quirio-backend-migrations --ignore-not-found=true

# Apply the migration job
echo "2️⃣ Creating migration job..."
kubectl apply -f k8s-simple/migration-job-fixed.yaml

# Wait for the job to start
echo "3️⃣ Waiting for job to start..."
sleep 5

# Follow the job logs
echo "4️⃣ Following migration job logs..."
kubectl logs -f job/quirio-backend-migrations -c migration-runner

# Check job status
echo "5️⃣ Checking job completion status..."
kubectl get job quirio-backend-migrations

# If successful, restart the main application
if kubectl wait --for=condition=complete --timeout=300s job/quirio-backend-migrations; then
    echo "✅ MIGRATIONS COMPLETED SUCCESSFULLY!"
    
    echo "6️⃣ Restarting main application..."
    kubectl rollout restart deployment/quirio-backend-app
    kubectl rollout status deployment/quirio-backend-app
    
    echo "🎉 APPLICATION READY!"
    echo "🔍 Check logs: kubectl logs -f deployment/quirio-backend-app -c quirio-backend"
else
    echo "❌ MIGRATION JOB FAILED"
    echo "Check job logs: kubectl logs job/quirio-backend-migrations -c migration-runner"
    exit 1
fi

# Clean up the completed job
echo "7️⃣ Cleaning up migration job..."
kubectl delete job quirio-backend-migrations