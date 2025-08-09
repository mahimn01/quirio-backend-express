#!/bin/bash

echo "📁 FLATTENING SYSTEM DOCUMENTS STRUCTURE"
echo "======================================="

# Check if we're in the right directory
if [ ! -d "assets/system-documents/Quirio System Docs" ]; then
    echo "❌ Error: Could not find assets/system-documents/Quirio System Docs"
    echo "Make sure you're running this from the project root directory"
    exit 1
fi

echo "1️⃣ Moving documents to correct structure..."

# Move all PDFs from nested structure to system-documents root
find "assets/system-documents/Quirio System Docs" -name "*.pdf" -exec cp {} "assets/system-documents/" \;

# Move XLSX files too
find "assets/system-documents/Quirio System Docs" -name "*.xlsx" -exec cp {} "assets/system-documents/" \;

echo "2️⃣ Counting moved documents..."
PDF_COUNT=$(find "assets/system-documents" -maxdepth 1 -name "*.pdf" | wc -l)
XLSX_COUNT=$(find "assets/system-documents" -maxdepth 1 -name "*.xlsx" | wc -l)

echo "✅ Moved $PDF_COUNT PDF files"
echo "✅ Moved $XLSX_COUNT XLSX files"

echo ""
echo "🎉 Documents are now in the correct structure!"
echo "The system documents service will find them at:"
echo "   assets/system-documents/*.pdf"
echo "   assets/system-documents/*.xlsx"