const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Game state
let gameState = {
    players: {},
    maze: [],
    exit: { x: 23, y: 23 },
    mazeWidth: 25,
    mazeHeight: 25
};

// Generate maze using recursive backtracking
function generateMaze(width, height) {
    const maze = Array(height).fill().map(() => Array(width).fill(1));
    
    function carve(x, y) {
        const directions = [
            [0, -2], [2, 0], [0, 2], [-2, 0]
        ].sort(() => Math.random() - 0.5);
        
        for (let [dx, dy] of directions) {
            const nx = x + dx;
            const ny = y + dy;
            
            if (nx > 0 && nx < width - 1 && ny > 0 && ny < height - 1 && maze[ny][nx] === 1) {
                maze[y + dy/2][x + dx/2] = 0;
                maze[ny][nx] = 0;
                carve(nx, ny);
            }
        }
    }
    
    maze[1][1] = 0;
    carve(1, 1);
    
    return maze;
}

// Initialize maze
gameState.maze = generateMaze(gameState.mazeWidth, gameState.mazeHeight);

// Serve static files
app.use(express.static('public'));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// WebSocket connection handling
wss.on('connection', (ws) => {
    console.log('New player connected. Total players:', wss.clients.size);
    
    // Send initial game state
    ws.send(JSON.stringify({
        type: 'init',
        maze: gameState.maze,
        exit: gameState.exit,
        players: Object.keys(gameState.players).reduce((acc, id) => {
            acc[id] = {
                x: gameState.players[id].x,
                y: gameState.players[id].y,
                color: gameState.players[id].color,
                name: gameState.players[id].name,
                winner: gameState.players[id].winner,
                time: gameState.players[id].time
            };
            return acc;
        }, {}),
        mazeWidth: gameState.mazeWidth,
        mazeHeight: gameState.mazeHeight
    }));
    
    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);
            
            switch(data.type) {
                case 'join':
                    gameState.players[data.player.id] = {
                        x: data.player.x,
                        y: data.player.y,
                        color: data.player.color,
                        name: data.player.name || 'Player',
                        ws: ws
                    };
                    
                    // Broadcast new player to all
                    broadcast({
                        type: 'playerJoined',
                        player: {
                            id: data.player.id,
                            x: data.player.x,
                            y: data.player.y,
                            color: data.player.color,
                            name: data.player.name
                        }
                    });
                    
                    console.log(`Player ${data.player.name} (${data.player.id}) joined`);
                    break;
                    
                case 'move':
                    if (gameState.players[data.player.id]) {
                        gameState.players[data.player.id].x = data.player.x;
                        gameState.players[data.player.id].y = data.player.y;
                        
                        // Broadcast movement to all other players
                        broadcast({
                            type: 'playerMoved',
                            player: {
                                id: data.player.id,
                                x: data.player.x,
                                y: data.player.y
                            }
                        }, ws);
                    }
                    break;
                    
                case 'win':
                    if (gameState.players[data.player.id]) {
                        gameState.players[data.player.id].winner = true;
                        gameState.players[data.player.id].time = data.time;
                        
                        // Broadcast win to all
                        broadcast({
                            type: 'playerWon',
                            player: {
                                id: data.player.id,
                                color: data.player.color,
                                name: gameState.players[data.player.id].name,
                                time: data.time
                            }
                        });
                        
                        console.log(`${gameState.players[data.player.id].name} won in ${data.time}s!`);
                    }
                    break;
                    
                case 'newMaze':
                    // Generate new maze
                    gameState.maze = generateMaze(gameState.mazeWidth, gameState.mazeHeight);
                    gameState.exit = { 
                        x: gameState.mazeWidth - 2, 
                        y: gameState.mazeHeight - 2 
                    };
                    
                    // Reset all players
                    for (let id in gameState.players) {
                        gameState.players[id].x = 1;
                        gameState.players[id].y = 1;
                        gameState.players[id].winner = false;
                        delete gameState.players[id].time;
                    }
                    
                    // Broadcast new maze to all
                    broadcast({
                        type: 'newMaze',
                        maze: gameState.maze,
                        exit: gameState.exit,
                        players: Object.keys(gameState.players).reduce((acc, id) => {
                            acc[id] = {
                                x: gameState.players[id].x,
                                y: gameState.players[id].y,
                                color: gameState.players[id].color,
                                name: gameState.players[id].name
                            };
                            return acc;
                        }, {})
                    });
                    
                    console.log('New maze generated');
                    break;
                    
                case 'chat':
                    broadcast({
                        type: 'chat',
                        message: data.message,
                        playerName: gameState.players[data.playerId]?.name || 'Player'
                    });
                    break;
            }
        } catch (error) {
            console.error('Error processing message:', error);
        }
    });
    
    ws.on('close', () => {
        // Remove player from game state
        for (let id in gameState.players) {
            if (gameState.players[id].ws === ws) {
                broadcast({
                    type: 'playerLeft',
                    playerId: id,
                    playerName: gameState.players[id].name
                });
                console.log(`Player ${gameState.players[id].name} disconnected`);
                delete gameState.players[id];
                break;
            }
        }
        console.log('Total players:', Object.keys(gameState.players).length);
    });
});

// Broadcast message to all connected clients
function broadcast(data, exclude = null) {
    const message = JSON.stringify(data);
    wss.clients.forEach((client) => {
        if (client !== exclude && client.readyState === WebSocket.OPEN) {
            client.send(message);
        }
    });
}

server.listen(PORT, '0.0.0.0', () => {
    console.log(`🎮 Cyber Maze Server running on port ${PORT}`);
    console.log(`🌐 Server ready for connections`);
});
