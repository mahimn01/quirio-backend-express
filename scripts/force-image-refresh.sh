#!/bin/bash

# Force Fresh Docker Image Deployment Script
# This script ensures Kubernetes always pulls the newest image

set -e

# Configuration
NAMESPACE="${NAMESPACE:-default}"
DEPLOYMENT_NAME="${DEPLOYMENT_NAME:-quirio-backend-app}"
CONTAINER_NAME="${CONTAINER_NAME:-quirio-backend}"

# Get current image
CURRENT_IMAGE=$(kubectl get deployment $DEPLOYMENT_NAME -n $NAMESPACE -o jsonpath='{.spec.template.spec.containers[?(@.name=="'$CONTAINER_NAME'")].image}')

echo "Current image: $CURRENT_IMAGE"

# Extract image without tag
IMAGE_BASE=$(echo $CURRENT_IMAGE | cut -d: -f1)

# Get latest commit SHA
COMMIT_SHA=$(git rev-parse --short HEAD)

# Create new image tag with current timestamp and commit
TIMESTAMP=$(date +%s)
NEW_IMAGE="$IMAGE_BASE:sha-$COMMIT_SHA"

echo "New image: $NEW_IMAGE"

# Update deployment with new image
kubectl set image deployment/$DEPLOYMENT_NAME $CONTAINER_NAME=$NEW_IMAGE -n $NAMESPACE

# Force restart to ensure fresh pull
kubectl rollout restart deployment/$DEPLOYMENT_NAME -n $NAMESPACE

# Wait for rollout to complete
echo "Waiting for deployment to complete..."
kubectl rollout status deployment/$DEPLOYMENT_NAME -n $NAMESPACE --timeout=300s

echo "Deployment completed successfully with fresh image!"

# Verify the new image is running
RUNNING_IMAGE=$(kubectl get pods -l app=quirio-backend -n $NAMESPACE -o jsonpath='{.items[0].spec.containers[?(@.name=="'$CONTAINER_NAME'")].image}')
echo "Currently running image: $RUNNING_IMAGE"