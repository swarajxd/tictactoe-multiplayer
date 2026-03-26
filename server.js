const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.static("public"));

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const scoresPath = path.join(__dirname, "scores.json");

// Create scores.json if it does not exist
if (!fs.existsSync(scoresPath)) {
  fs.writeFileSync(scoresPath, JSON.stringify({}, null, 2));
}

function loadScores() {
  try {
    const data = fs.readFileSync(scoresPath, "utf-8");
    return JSON.parse(data || "{}");
  } catch (err) {
    console.log("Error reading scores.json:", err.message);
    return {};
  }
}

function saveScores(scores) {
  try {
    fs.writeFileSync(scoresPath, JSON.stringify(scores, null, 2));
  } catch (err) {
    console.log("Error writing scores.json:", err.message);
  }
}

function incrementScore(username) {
  const scores = loadScores();
  scores[username] = (scores[username] || 0) + 1;
  saveScores(scores);
}

app.get("/leaderboard", (req, res) => {
  const scores = loadScores();

  const leaderboard = Object.entries(scores)
    .map(([username, score]) => ({ username, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  res.json(leaderboard);
});

const rooms = {};

function createBoard() {
  return ["", "", "", "", "", "", "", "", ""];
}

function checkWinner(board) {
  const wins = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6]
  ];

  for (const [a, b, c] of wins) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }

  return null;
}

function findRoomBySocketId(socketId) {
  for (const [roomId, room] of Object.entries(rooms)) {
    if (room.players.some((p) => p.id === socketId)) {
      return { roomId, room };
    }
  }
  return null;
}

io.on("connection", (socket) => {
  console.log("Connected:", socket.id);

  socket.on("createRoom", ({ username }) => {
    if (!username || !username.trim()) {
      socket.emit("errorMsg", "Username is required");
      return;
    }

    const roomId = Math.random().toString(36).substring(2, 7).toUpperCase();

    rooms[roomId] = {
      players: [{ id: socket.id, username: username.trim(), symbol: "X" }],
      board: createBoard(),
      turn: "X"
    };

    socket.join(roomId);

    socket.emit("roomCreated", {
      roomId,
      symbol: "X"
    });

    socket.emit("waitingForPlayer", { roomId });

    console.log(`Room created: ${roomId} by ${username.trim()}`);
  });

  socket.on("joinRoom", ({ roomId, username }) => {
    if (!roomId || !username || !username.trim()) {
      socket.emit("errorMsg", "Room code and username are required");
      return;
    }

    roomId = roomId.trim().toUpperCase();
    const room = rooms[roomId];

    if (!room) {
      socket.emit("errorMsg", "Room not found");
      return;
    }

    if (room.players.length >= 2) {
      socket.emit("errorMsg", "Room is full");
      return;
    }

    room.players.push({
      id: socket.id,
      username: username.trim(),
      symbol: "O"
    });

    socket.join(roomId);

    console.log(`Player joined room ${roomId}: ${username.trim()}`);

    io.to(roomId).emit("startGame", {
      roomId,
      players: room.players,
      board: room.board,
      turn: room.turn
    });
  });

  socket.on("move", ({ roomId, index }) => {
    if (!roomId) return;

    roomId = roomId.trim().toUpperCase();
    const room = rooms[roomId];
    if (!room) return;

    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    if (player.symbol !== room.turn) return;
    if (room.board[index] !== "") return;

    room.board[index] = player.symbol;

    const winnerSymbol = checkWinner(room.board);

    if (winnerSymbol) {
      const winnerPlayer = room.players.find((p) => p.symbol === winnerSymbol);

      if (winnerPlayer) {
        incrementScore(winnerPlayer.username);
      }

      io.to(roomId).emit("gameOver", {
        winner: winnerPlayer ? winnerPlayer.username : "Unknown",
        board: room.board
      });

      delete rooms[roomId];
      return;
    }

    if (!room.board.includes("")) {
      io.to(roomId).emit("gameOver", {
        winner: "Draw",
        board: room.board
      });

      delete rooms[roomId];
      return;
    }

    room.turn = room.turn === "X" ? "O" : "X";

    io.to(roomId).emit("updateBoard", {
      board: room.board,
      turn: room.turn
    });
  });

  socket.on("disconnect", () => {
    console.log("Disconnected:", socket.id);

    const found = findRoomBySocketId(socket.id);
    if (!found) return;

    const { roomId } = found;

    io.to(roomId).emit("opponentLeft", {
      message: "A player disconnected. Room closed."
    });

    delete rooms[roomId];
  });
});
const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log("Server running on http://localhost:${PORT}");
});
