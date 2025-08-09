#!/bin/bash

# GCP Cost Analysis and Optimization Script
# This script helps identify cost drivers and provides optimization recommendations

set -e

echo "🔍 GCP Cost Analysis and Optimization Report"
echo "=============================================="

# Check current GKE cluster status
echo "📊 Current GKE Cluster Status:"
echo "------------------------------"

if command -v kubectl &> /dev/null; then
    echo "✅ kubectl is available"
    
    # Get cluster info
    echo "Cluster Info:"
    kubectl cluster-info 2>/dev/null || echo "❌ Not connected to cluster"
    
    echo ""
    echo "Current Deployments:"
    kubectl get deployments --all-namespaces -o custom-columns=NAMESPACE:.metadata.namespace,NAME:.metadata.name,REPLICAS:.spec.replicas,AVAILABLE:.status.availableReplicas 2>/dev/null || echo "❌ Cannot get deployments"
    
    echo ""
    echo "Current Resource Usage:"
    kubectl top pods --all-namespaces 2>/dev/null || echo "❌ Metrics server not available"
    
else
    echo "❌ kubectl not available - install gcloud and configure cluster access"
fi

echo ""
echo "💰 Cost Optimization Recommendations:"
echo "------------------------------------"

echo "1. **Resource Right-Sizing** (Immediate Impact)"
echo "   - Current config requests up to 1GB RAM + 1000m CPU per pod"
echo "   - Recommended: Start with 256MB RAM + 250m CPU"
echo "   - Potential savings: 60-75% on compute costs"
echo ""

echo "2. **Image Optimization** (Build & Transfer Costs)"
echo "   - Current Dockerfile is well-optimized with multi-stage build"
echo "   - Remove temporary files during builds"
echo "   - Use .dockerignore to exclude unnecessary files"
echo ""

echo "3. **Node Pool Optimization**"
echo "   - Use preemptible/spot instances for non-production workloads"
echo "   - Consider smaller machine types (e2-medium instead of e2-standard-4)"
echo "   - Enable cluster autoscaler"
echo ""

echo "4. **Storage Optimization**"
echo "   - Review persistent volume usage"
echo "   - Use regional persistent disks only when necessary"
echo "   - Consider using ephemeral storage for temporary files"
echo ""

echo "5. **Service-Level Optimizations**"
echo "   - Artifact Registry: Enable image cleanup policies"
echo "   - Cloud SQL: Use db-f1-micro for development"
echo "   - Load Balancer: Consider ingress instead of LoadBalancer services"
echo ""

echo "📋 Immediate Actions to Reduce Costs:"
echo "-----------------------------------"

echo "1. Apply the optimized resource limits:"
echo "   kubectl patch deployment quirio-backend-app -p '{\"spec\":{\"template\":{\"spec\":{\"containers\":[{\"name\":\"quirio-backend\",\"resources\":{\"requests\":{\"memory\":\"256Mi\",\"cpu\":\"250m\"},\"limits\":{\"memory\":\"512Mi\",\"cpu\":\"500m\"}}}]}}}}'"
echo ""

echo "2. Enable horizontal pod autoscaling:"
echo "   kubectl autoscale deployment quirio-backend-app --cpu-percent=70 --min=1 --max=3"
echo ""

echo "3. Check for unused resources:"
echo "   gcloud compute instances list --filter='status:TERMINATED'"
echo "   gcloud compute disks list --filter='status:READY AND -users:*'"
echo ""

echo "4. Set up budget alerts (run in gcloud CLI):"
echo "   gcloud billing budgets create --billing-account=YOUR_BILLING_ID --display-name='Quirio Monthly Budget' --budget-amount=30USD --threshold-rules=percent:50,percent:90"
echo ""

echo "🎯 Expected Monthly Cost Reduction:"
echo "----------------------------------"
echo "Current estimated spend: ~\$90/month"
echo "Optimized estimated spend: ~\$20-35/month"
echo "Potential savings: \$55-70/month (60-75%)"

echo ""
echo "✅ Next Steps:"
echo "1. Apply the configuration changes already made"
echo "2. Monitor resource usage for 1 week" 
echo "3. Adjust limits based on actual usage patterns"
echo "4. Set up cost monitoring and alerts"
echo "5. Review and optimize quarterly"