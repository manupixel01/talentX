#!/bin/bash
# Start both backend and frontend dev servers
export PATH="/Users/user1/.local/bin:$PATH"

echo "🚀 Starting TalentX..."
echo ""
echo "  Backend API → http://localhost:3001"
echo "  Frontend    → http://localhost:5173"
echo ""
echo "  Press Ctrl+C to stop both servers"
echo ""
echo "  [NEW] To access the app from your phone or outside your network:"
echo "        Open a NEW terminal window and run: ./tunnel.sh"
echo ""

cd "$(dirname "$0")"
npm run dev
