// ===================================
// server.js (Versi 4.1 - Perbaikan Bug Babak Baru)
// ===================================

const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const cors = require('cors');

const app = express();
app.use(cors());
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// ===================================
// KONFIGURASI GAME (dari game.js)
// ===================================
const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const SUITS = ['diamond', 'club', 'heart', 'spade'];
const RANK_VALUES = {};
RANKS.forEach((rank, index) => { RANK_VALUES[rank] = index; });
const SUIT_VALUES = {};
SUITS.forEach((suit, index) => { SUIT_VALUES[suit] = index; });
const HIGH_CARD_CUTOFF = RANK_VALUES['Q'] * 4;
const HIGH_CARD_CUTOFF_HARD = RANK_VALUES['J'] * 4;

app.get('/', (req, res) => {
  res.send('<h1>Server PokerQing Aktif! (v4.1)</h1>');
});

/** @type {Object.<string, Room>} */
const rooms = {};

// ===================================
// HELPER FUNCTIONS (PENTING)
// ===================================

function generateRoomId() {
  let id;
  const chars = 'ABCDEFGHIJKLMNPQRSTUVWXYZ123456789';
  do {
    id = '';
    for (let i = 0; i < 4; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
  } while (rooms[id]);
  return id;
}

function getPlayerAndRoom(socketId) {
    for (const roomId in rooms) {
        const room = rooms[roomId];
        const player = room.players.find(p => p.id === socketId);
        if (player) {
            return { player, room };
        }
    }
    return null;
}

function broadcastRoomUpdate(roomId) {
    if (rooms[roomId]) {
        io.to(roomId).emit('roomUpdate', rooms[roomId]);
    }
}

function cleanupRoom(roomId) {
    if (rooms[roomId]) {
        delete rooms[roomId];
        console.log(`🧹 Room ${roomId} dibersihkan.`);
    }
}

// ===================================
// HELPER FUNGSI GAME (LOGIKA INTI)
// ===================================
// (Semua fungsi createDeck, shuffle, getComboDetails, isComboValid, etc. 
//  tetap sama persis seperti sebelumnya)

function createDeck() {
    const deck = [];
    for (const suit of SUITS) {
        for (const rank of RANKS) {
            deck.push({
                rank: rank, suit: suit,
                rankValue: RANK_VALUES[rank], suitValue: SUIT_VALUES[suit],
                value: (RANK_VALUES[rank] * 4) + SUIT_VALUES[suit],
                id: `${rank}-${suit}`
            });
        }
    }
    return deck;
}

function shuffle(deck) {
    let currentIndex = deck.length, randomIndex;
    while (currentIndex != 0) {
        randomIndex = Math.floor(Math.random() * currentIndex);
        currentIndex--;
        [deck[currentIndex], deck[randomIndex]] = [deck[randomIndex], deck[currentIndex]];
    }
    return deck;
}

function getRankCounts(cards) {
    const counts = {};
    for (const card of cards) { counts[card.rank] = (counts[card.rank] || 0) + 1; }
    return counts;
}

function isStraight(cards) {
    if (cards.length < 3) return false;
    for (let i = 1; i < cards.length; i++) {
        if (cards[i].rankValue !== cards[i - 1].rankValue + 1) { return false; }
    }
    return true;
}

function isFlush(cards) {
    if (cards.length === 0) return false;
    const suit = cards[0].suit;
    return cards.every(card => card.suit === suit);
}

function isSeri(cards) {
    if (cards.length !== 3) return false;
    return isStraight(cards) && isFlush(cards);
}

function getComboDetails(cards) {
    if (!cards || cards.length === 0) return { type: 'invalid' };
    cards.sort((a, b) => a.value - b.value);
    const len = cards.length;
    const counts = getRankCounts(cards);
    const ranks = Object.keys(counts);
    if (len === 5) {
        const straight = isStraight(cards);
        const flush = isFlush(cards);
        const highCard = cards[len - 1];
        if (straight && flush) {
            return { type: 'straight-flush', value: highCard.value, cards: cards, isBomb: true };
        }
        if (ranks.length === 2 && (counts[ranks[0]] === 3 || counts[ranks[1]] === 3)) {
            const trisRank = (counts[ranks[0]] === 3) ? ranks[0] : ranks[1];
            const trisHighCard = cards.findLast(c => c.rank === trisRank);
            return { type: 'full-house', value: trisHighCard.value, cards: cards };
        }
        if (flush) {
            return { type: 'flush', value: highCard.value, cards: cards };
        }
        if (straight) {
            return { type: 'straight', value: highCard.value, cards: cards };
        }
        
        let pairRank = null;
        for (const rank in counts) {
            if (counts[rank] === 2) { pairRank = rank; break; }
        }
        if (pairRank) {
            const otherCards = cards.filter(c => c.rank !== pairRank);
            if (isSeri(otherCards)) {
                return { type: 'seri-buntut', value: otherCards[2].value, cards: cards };
            }
        }

        let trisRank = null;
        for (const rank in counts) {
            if (counts[rank] === 3) { trisRank = rank; break; }
        }

        if (trisRank) {
            const sisaCards = cards.filter(c => c.rank !== trisRank);
            const trisCards = cards.filter(c => c.rank === trisRank);
            for (const trisCard of trisCards) {
                const potentialSeri = [...sisaCards, trisCard];
                potentialSeri.sort((a,b) => a.value - b.value);
                if (isSeri(potentialSeri)) {
                    return { type: 'seri-buntut', value: potentialSeri[2].value, cards: cards };
                }
            }
        }
    }
    if (len === 4) {
        if (ranks.length === 1) {
            return { type: '4-of-a-kind', value: cards[3].value, cards: cards, isBomb: true };
        }
        if (ranks.length === 2 && counts[ranks[0]] === 2 && counts[ranks[1]] === 2) {
            const rankVal1 = RANK_VALUES[ranks[0]];
            const rankVal2 = RANK_VALUES[ranks[1]];
            if (Math.abs(rankVal1 - rankVal2) === 1) {
                return { type: 'bro-sis', value: cards[3].value, cards: cards };
            }
        }
  }
    if (len === 3) {
        if (ranks.length === 1) {
            return { type: 'tris', value: cards[2].value, cards: cards };
        }
        if (isStraight(cards) && isFlush(cards)) {
            return { type: 'seri', value: cards[2].value, cards: cards };
        }
    }
    if (len === 2) {
        if (ranks.length === 1) {
            return { type: '1-pair', value: cards[1].value, cards: cards };
        }
    }
    if (len === 1) {
        return { type: 'one-card', value: cards[0].value, cards: cards };
    }
    return { type: 'invalid' };
}

const COMBO_5_CARD_RANKS = {
    'straight': 1,
    'flush': 2,
    'full-house': 3,
    'straight-flush': 4
};

function isComboValid(newCombo, pileCombo) {
    // 1. Meja Kosong
    if (!pileCombo || pileCombo.type === 'invalid') {
        return true;
    }

    // 2. Definisikan Status
    const isNewBomb = newCombo.isBomb === true;
    const isPileBomb = pileCombo.isBomb === true;
    const isPileSingleTwo = (pileCombo.type === 'one-card' && pileCombo.cards[0].rank === '2');

    // 3. Logika Bomb (Kartu Baru adalah Bomb)
    if (isNewBomb) {
        if (isPileSingleTwo) {
            return true; // Bomb vs 2
        }
        if (isPileBomb) {
            // Bomb vs Bomb
            const newRank_5card = COMBO_5_CARD_RANKS[newCombo.type]; // (4=SF, undefined=4ofK)
            const pileRank_5card = COMBO_5_CARD_RANKS[pileCombo.type];
            
            if (newRank_5card && !pileRank_5card) return true; // SF (baru) vs 4ofK (lama)
            if (!newRank_5card && pileRank_5card) return false; // 4ofK (baru) vs SF (lama)
            
            // Keduanya SF atau Keduanya 4ofK
            return newCombo.value > pileCombo.value; 
        }
        return true; // Bomb vs Non-Bomb (Misal: 4ofK vs Full House)
    }
    
    // 4. Logika Non-Bomb (Kartu Baru BUKAN Bomb)
    if (!isNewBomb) {
        if (isPileBomb) {
            return false; // Non-Bomb vs Bomb
        }
        
        // --- INI ADALAH PERBAIKANNYA ---
        if (isPileSingleTwo) {
            // Meja adalah '2' tunggal.
            // Kartu baru (non-bomb) HARUS '2' tunggal juga.
            if (newCombo.type === 'one-card' && newCombo.cards[0].rank === '2') {
                // Keduanya 2 tunggal, cek nilai
                return newCombo.value > pileCombo.value; // (Misal: 2 Sekop vs 2 Keriting)
            }
            // Jika kartu baru BUKAN 2 tunggal (misal King, atau Pair 3)
            return false; 
        }
        // --- AKHIR PERBAIKAN ---

        // 5. Logika Normal vs Normal (Bukan Bomb, Bukan '2' tunggal)
        const newRank_5card = COMBO_5_CARD_RANKS[newCombo.type];
        const pileRank_5card = COMBO_5_CARD_RANKS[pileCombo.type];

        // Kasus A: 5-Kartu vs 5-Kartu
        if (newRank_5card && pileRank_5card) {
            if (newRank_5card > pileRank_5card) return true;
            if (newRank_5card === pileRank_5card && newCombo.value > pileCombo.value) return true;
            return false; // Kalah hierarki 5 kartu
        }

        // Kasus B: Tipe Sama (Pair vs Pair, Tris vs Tris, dll)
        if (newCombo.type === pileCombo.type && newCombo.value > pileCombo.value) {
            return true;
        }
    }
    
    // Semua kasus lain gagal
    return false;
}

// ===================================
// LOGIKA BOT AI (SERVER-SIDE)
// ===================================
// (Semua fungsi AI Bot: findPossibleCounters, findAllOpeningCombos, 
//  chooseOpeningPlay, chooseCounterPlay, runBotTurn...
//  tetap sama persis seperti sebelumnya)

function findPossibleCounters(hand, pileCombo) {
    const possiblePlays = [];
    const n = hand.length;
    const pileType = pileCombo.type;
    const pileValue = pileCombo.value;

    const isPileSingleTwo = (
        pileType === 'one-card' &&
        pileCombo.cards[0].rank === '2'
    );

    if (isPileSingleTwo) {
        console.log("AI: Meja adalah '2' tunggal, mencari Bomb...");
        const allCombos = findAllOpeningCombos(hand);
        const allBombs = allCombos.filter(c =>
            c.type === '4-of-a-kind' || c.type === 'straight-flush'
        );
        if (allBombs.length > 0) {
            allBombs.sort((a, b) => a.value - b.value);
            return allBombs;
        }
        return [];
    }

    const allCombos = findAllOpeningCombos(hand);
    const allBombs = allCombos.filter(c =>
        c.type === '4-of-a-kind' || c.type === 'straight-flush'
    );
    possiblePlays.push(...allBombs);
    
    const comboLength = pileCombo.cards.length;

    function findCombinations(startIndex, currentCombo) {
        if (currentCombo.length === comboLength) {
            const combo = getComboDetails([...currentCombo]);

            if (combo.type === 'invalid') {
                return;
            }

            let isValidPlay = false;
            const pileRank = COMBO_5_CARD_RANKS[pileCombo.type];
            const newRank = COMBO_5_CARD_RANKS[combo.type];

            if (combo.cards.length === 5 && pileCombo.cards.length === 5 && newRank && pileRank) {
                if (newRank > pileRank) {
                    isValidPlay = true;
                } else if (newRank === pileRank && combo.value > pileValue) {
                    isValidPlay = true;
                }
            } else if (combo.type === pileType && combo.value > pileValue) {
                isValidPlay = true;
            }

            if (isValidPlay) {
                possiblePlays.push(combo);
            }
            return;
        }
        for (let i = startIndex; i < n; i++) {
            currentCombo.push(hand[i]);
            findCombinations(i + 1, currentCombo);
            currentCombo.pop();
        }
    }
    
    findCombinations(0, []);
    
    const uniquePlays = [];
    const seenPlays = new Set();
    for (const combo of possiblePlays) {
         const comboId = combo.cards.map(c => c.id).join(',');
         if (!seenPlays.has(comboId)) {
             seenPlays.add(comboId);
             uniquePlays.push(combo);
         }
    }
    
    uniquePlays.sort((a, b) => a.value - b.value);
    return uniquePlays;
}

function findAllOpeningCombos(hand) {
    const allCombos = [];
    const n = hand.length;

    for (let i = 0; i < n; i++) {
        allCombos.push(getComboDetails([hand[i]]));
    }
    for (let i = 0; i < n - 1; i++) {
        if (hand[i].rank === hand[i+1].rank) {
            allCombos.push(getComboDetails([hand[i], hand[i+1]]));
        }
    }
    for (let i = 0; i < n - 2; i++) {
        if (hand[i].rank === hand[i+1].rank && hand[i+1].rank === hand[i+2].rank) {
            allCombos.push(getComboDetails([hand[i], hand[i+1], hand[i+2]]));
        }
    }
    if (n >= 3) {
        function find3CardCombinations(startIndex, currentCombo) {
            if (currentCombo.length === 3) {
                const combo = getComboDetails([...currentCombo]);
                if (combo.type === 'seri') {
                    allCombos.push(combo);
                }
                return;
            }
            if (startIndex >= n) return;
            for (let i = startIndex; i < n; i++) {
                currentCombo.push(hand[i]);
                find3CardCombinations(i + 1, currentCombo);
                currentCombo.pop();
            }
        }
        find3CardCombinations(0, []);
    }

    for (let i = 0; i < n - 3; i++) {
        if (hand[i].rank === hand[i+1].rank && hand[i+1].rank === hand[i+2].rank && hand[i+2].rank === hand[i+3].rank) {
            allCombos.push(getComboDetails([hand[i], hand[i+1], hand[i+2], hand[i+3]]));
        }
    }
    if (n >= 4) {
        function find4CardCombinations(startIndex, currentCombo) {
            if (currentCombo.length === 4) {
                const combo = getComboDetails([...currentCombo]);
                if (combo.type === 'bro-sis') {
                    allCombos.push(combo);
                }
                return;
            }
            if (startIndex >= n) return;
            for (let i = startIndex; i < n; i++) {
                currentCombo.push(hand[i]);
                find4CardCombinations(i + 1, currentCombo);
                currentCombo.pop();
            }
        }
        find4CardCombinations(0, []);
    }
    
    if (n >= 5) {
        function find5CardCombinations(startIndex, currentCombo) {
            if (currentCombo.length === 5) {
                const combo = getComboDetails([...currentCombo]);
                if (combo.type === 'straight' || combo.type === 'flush' || 
                    combo.type === 'full-house' || combo.type === 'straight-flush' ||
                    combo.type === 'seri-buntut') {
                    allCombos.push(combo);
                }
                return;
            }
            if (startIndex >= n) return;
            const limit = Math.min(startIndex + (n - startIndex), n); 
            for (let i = startIndex; i < limit; i++) {
                if (allCombos.length > 50) break;
                
                currentCombo.push(hand[i]);
                find5CardCombinations(i + 1, currentCombo);
                currentCombo.pop();
            }
        }
        find5CardCombinations(0, []);
   }
    
    const validCombos = allCombos.filter(c => c.type !== 'invalid');
    const uniqueCombos = [];
    const seenCombos = new Set();
    for (const combo of validCombos) {
        const comboId = combo.cards.map(c => c.id).join(',');
        if (!seenCombos.has(comboId)) {
            seenCombos.add(comboId);
            uniqueCombos.push(combo);
        }
    }

    uniqueCombos.sort((a, b) => a.value - b.value);
    return uniqueCombos;
}

function chooseOpeningPlay(allOpeners, hand, playerIndex, gameState) {
    if (allOpeners.length === 0) return null;

    let isEndGame = false;
    if (gameState.difficulty === 'hard') {
        for (let i = 0; i < gameState.playerCount; i++) {
            if (i !== playerIndex && gameState.playerHands[i].length <= 1 && gameState.playerStatus[i] === 0) {
                isEndGame = true;
                break;
            }
        }
    }
    if (isEndGame) {
        console.log(`Bot ${playerIndex} (Hard): END GAME! Player sisa 1. Main kartu tinggi.`);
        const highPairs = allOpeners.filter(c => c.type === '1-pair' && c.value >= HIGH_CARD_CUTOFF_HARD);
        const highSingles = allOpeners.filter(c => c.type === 'one-card' && c.value >= HIGH_CARD_CUTOFF_HARD && c.cards[0].rank !== '2');
        if (highPairs.length > 0) return highPairs[highPairs.length - 1]; 
        if (highSingles.length > 0) return highSingles[highSingles.length - 1]; 
    }

    if (gameState.difficulty === 'easy') {
        const playPair = Math.random() < 0.25; 
        if (playPair) {
            const weakestPair = allOpeners.find(c => c.type === '1-pair');
            if (weakestPair) return weakestPair;
        }
        const weakestCard = allOpeners.find(c => c.type === 'one-card');
        if (weakestCard) return weakestCard;
        return allOpeners[0];
    }
    
    if (gameState.difficulty === 'normal') {
        const allPairs = allOpeners.filter(c => c.type === '1-pair');
        const allTris = allOpeners.filter(c => c.type === 'tris');
        const allSingles = allOpeners.filter(c => c.type === 'one-card');
        if (allPairs.length > 0) {
            if (hand.length > 6) { 
                const safePairs = allPairs.filter(c => c.value < RANK_VALUES['A'] * 4);
                if (safePairs.length > 0) return safePairs[0];
            } else {
                return allPairs[0]; 
            }
        }
        if (allTris.length > 0) return allTris[0];
        if (allSingles.length > 0) return allSingles[0];
        return allOpeners[0];
    }

    if (gameState.difficulty === 'hard') {
        const handSize = hand.length;

        if (handSize <= 5) {
            console.log(`Bot ${playerIndex} (Hard): FASE AKHIR (<=5 kartu). Simpan J+`);
            const lowCardCombos = allOpeners.filter(c => c.cards.every(card => card.value < HIGH_CARD_CUTOFF_HARD));
            
            const low5 = lowCardCombos.find(c => c.cards.length === 5);
            if (low5) return low5;
            const lowTris = lowCardCombos.find(c => c.type === 'tris');
            if (lowTris) return lowTris;
            const lowPair = lowCardCombos.find(c => c.type === '1-pair');
            if (lowPair) return lowPair;
            const lowSingle = lowCardCombos.find(c => c.type === 'one-card');
            if (lowSingle) return lowSingle;

            console.log(`Bot ${playerIndex} (Hard): Terpaksa main J+ (Opening)`);
            return allOpeners[0];
        
        } else {
            console.log(`Bot ${playerIndex} (Hard): FASE AWAL (>5 kartu). Agresif.`);
            const isSafeCard = (card) => card.rank !== 'A' && card.rank !== '2';

            const safeOpeners = allOpeners.filter(c => 
                c.cards.length === 5 || c.cards.every(isSafeCard)
            );

            const safe5 = safeOpeners.find(c => c.cards.length === 5);
            if (safe5) return safe5;
            const safeTris = safeOpeners.find(c => c.type === 'tris');
            if (safeTris) return safeTris;
            const safePair = safeOpeners.find(c => c.type === '1-pair');
            if (safePair) return safePair;
            const safeSingle = safeOpeners.find(c => c.type === 'one-card');
            if (safeSingle) return safeSingle;

            console.log(`Bot ${playerIndex} (Hard): Terpaksa main A/2 (Opening)`);
            return allOpeners[0];
        }
    }
    
    return allOpeners[0];
}

function chooseCounterPlay(allCounters, pileCombo, playerIndex, gameState) {
    if (allCounters.length === 0) return null;
    
    if (gameState.difficulty === 'easy') {
        if (pileCombo.type === '1-pair' && pileCombo.value >= RANK_VALUES['Q'] * 4) {
            return null; 
        }
        if (pileCombo.cards.length >= 3 && pileCombo.cards.length <= 4) {
            if (Math.random() < 0.7) return null;
        }
        if (pileCombo.cards.length === 5) {
            if (Math.random() < 0.9) return null;
        }
        return allCounters[0];
    }
    
    if (gameState.difficulty === 'normal') {
        if (pileCombo.cards.length >= 3 && pileCombo.cards.length <= 4) {
            if (Math.random() < 0.3) return null;
        }
        if (pileCombo.cards.length === 5) {
            if (Math.random() < 0.5) return null;
        }
        return allCounters[0];
    }
    
    if (gameState.difficulty === 'hard') {
        const handSize = gameState.playerHands[playerIndex].length;

        let isEndGame = false;
        for (let i = 0; i < gameState.playerCount; i++) {
            if (i !== playerIndex && gameState.playerHands[i].length <= 1 && gameState.playerStatus[i] === 0) {
                isEndGame = true;
                break;
            }
        }
        if (isEndGame) {
            console.log(`Bot ${playerIndex} (Hard): END GAME! Player sisa 1. Agresif!`);
            return allCounters[0];
        }

        if (handSize <= 5) {
            console.log(`Bot ${playerIndex} (Hard): FASE AKHIR (<=5 kartu). Simpan J+`);
            const lowCardCounters = allCounters.filter(c => c.cards.every(card => card.value < HIGH_CARD_CUTOFF_HARD));
        
            if (lowCardCounters.length > 0) {
                return lowCardCounters[0];
            }
            
            if (pileCombo.value >= HIGH_CARD_CUTOFF_HARD) { 
                console.log(`Bot ${playerIndex} (Hard): Terpaksa main J+ (lawan ${pileCombo.type} ${pileCombo.value})`);
                return allCounters[0];
            } else {
                console.log(`Bot ${playerIndex} (Hard): Lawan ${pileCombo.type} (value ${pileCombo.value}), tapi saya simpan J+. SKIP.`);
                return null;
            }

        } else {
            console.log(`Bot ${playerIndex} (Hard): FASE AWAL (>5 kartu). Agresif.`);
            const isSafeCard = (card) => card.rank !== 'A' && card.rank !== '2';
       
            const safeCounters = allCounters.filter(c => 
                c.cards.length === 5 || c.cards.every(isSafeCard)
            );

            if (safeCounters.length > 0) {
                return safeCounters[0];
           }

            if (pileCombo.value >= HIGH_CARD_CUTOFF) {
                console.log(`Bot ${playerIndex} (Hard): Terpaksa main A/2 (Counter)`);
                return allCounters[0];
            } else {
                console.log(`Bot ${playerIndex} (Hard): Lawan ${pileCombo.type} (value ${pileCombo.value}), tapi saya simpan A/2. SKIP.`);
                return null;
            }
        }
    }
    
    return allCounters[0];
}

function runBotTurn(room, botPlayer, botIndex) {
    const state = room.gameState;
    const hand = room.secretHands[botIndex];
    const pileCombo = state.currentPlayPile.length > 0 ? getComboDetails(state.currentPlayPile) : null;
    
    const mockGameState = {
        difficulty: botPlayer.difficulty,
        playerCount: room.settings.maxPlayers,
        playerHands: room.secretHands,
        playerStatus: state.playerStatus
    };
    
    let playToMake = null;
    let isOpeningTurn = (!pileCombo || pileCombo.type === 'invalid');
    let isFirstTurnOfRound = state.isFirstTurn || (state.lastPlayerToPlay === botIndex);

    if (isOpeningTurn) {
        const allOpeners = findAllOpeningCombos(hand);
        playToMake = chooseOpeningPlay(allOpeners, hand, botIndex, mockGameState); 
        if (playToMake === null && isFirstTurnOfRound) {
            console.warn(`Bot ${botPlayer.name} (Server): AI ingin Skip, tapi dipaksa main.`);
            if (allOpeners.length > 0) {
                playToMake = allOpeners[0]; 
            }
        }
    } else {
        const allCounters = findPossibleCounters(hand, pileCombo);
        playToMake = chooseCounterPlay(allCounters, pileCombo, botIndex, mockGameState);
    }
    
    if (playToMake) {
        if (!isFirstTurnOfRound) { 
            const pokerCheck = isMoveValidAtauranPoker(hand, playToMake.cards);
            if (!pokerCheck.valid) {
                console.log(`Bot ${botPlayer.name} (Server): Batal main karena ${pokerCheck.message}`);
                playToMake = null;
            }
        }
    }
    
    if (playToMake) {
        console.log(`🤖 Aksi Bot: ${botPlayer.name} main ${playToMake.type}`);
        
        const isBombWin = (
            playToMake.isBomb &&
            pileCombo &&
            pileCombo.type === 'one-card' &&
            pileCombo.cards[0].rank === '2'
        );

        if (isBombWin) {
            console.log(`🔥 BOMB WIN (BOT): ${botPlayer.name} ...`);
            const results = [];
            room.players.forEach((p, index) => {
                if (index === botIndex) {
                    state.playerStatus[index] = 1;
                    results.push({ name: p.name, rank: 1 });
                } else {
                    state.playerStatus[index] = state.settings.maxPlayers;
                    results.push({ name: p.name, rank: state.settings.maxPlayers });
                }
            });
            state.statusText = `🔥 ${botPlayer.name} MENANG DENGAN BOMB! 🔥`;
            state.currentPlayPile = playToMake.cards;
            
            room.lastGameWinnerIndex = botIndex;
            broadcastGameState(room.id);
            io.to(room.id).emit('gameEnded', { results: results.sort((a,b) => a.rank - b.rank), reason: 'bomb' });
            return;
        }
        
        state.currentPlayPile = playToMake.cards;
        state.lastPlayerToPlay = botIndex;
        if (state.isFirstTurn) state.isFirstTurn = false;
        
        room.secretHands[botIndex] = hand.filter(card => 
            !playToMake.cards.some(playedCard => playedCard.id === card.id)
        );
        
        if (room.secretHands[botIndex].length === 0 && state.playerStatus[botIndex] === 0) {
            console.log(`🎉 PEMENANG (BOT): ${botPlayer.name} selesai!`);
            const finishedCount = state.playerStatus.filter(s => s > 0).length;
            const newRank = finishedCount + 1;
            state.playerStatus[botIndex] = newRank;
            state.statusText = `🎉 ${botPlayer.name} Selesai! (Juara ${newRank}). Giliran diwariskan.`;

            if (newRank === state.settings.maxPlayers - 1) {
                console.log(`Game di room ${room.id} Selesai (Normal).`);
                
                const loserIndex = state.playerStatus.findIndex(s => s === 0);
                if (loserIndex > -1) {
                    state.playerStatus[loserIndex] = state.settings.maxPlayers;
                }
                
                const results = room.players.map((p, index) => ({
                    name: p.name,
                    rank: state.playerStatus[index]
                })).sort((a, b) => a.rank - b.rank);
                const winnerName = results[0].name;
                const winnerIndex = room.players.findIndex(p => p.name === winnerName);
                if (winnerIndex > -1) {
                    room.lastGameWinnerIndex = winnerIndex; // <-- TAMBAHKAN INI
                }

                broadcastGameState(room.id);
                io.to(room.id).emit('gameEnded', { results: results, reason: 'normal' });
                return;
            }
        }
        
    } else {
        console.log(`🤖 Aksi Bot: ${botPlayer.name} 'Skip'`);
    }
    
    triggerNextTurn(room.id);
}

function broadcastGameState(roomId) {
    const room = rooms[roomId];
    if (room && room.gameState) {
        const publicState = { ...room.gameState };
        
        publicState.hostId = room.hostId;

        publicState.players = room.players.map((p, index) => ({
            id: p.id,
            name: p.name,
            isBot: p.isBot,
            cardCount: room.secretHands[index] ? room.secretHands[index].length : 0
        }));
        
        room.gameState = publicState;
        
        io.to(roomId).emit('gameStateUpdate', publicState);
    }
}

function isMoveValidAtauranPoker(hand, cardsToPlay) {
    const remainingCardsCount = hand.length - cardsToPlay.length;
    
    if (remainingCardsCount === 0) {
        const isAllTwos = cardsToPlay.every(card => card.rank === '2');
        const combo = getComboDetails(cardsToPlay);
        if (isAllTwos && combo.cards.length < 5) {
            return { valid: false, message: "Tidak boleh menyelesaikan permainan dengan kartu 2 (single/pair/tris)!" };
        }
    }
    if (remainingCardsCount === 1) {
        const remainingCard = hand.find(handCard => 
            !cardsToPlay.some(selectedCard => selectedCard.id === handCard.id)
        );
        if (remainingCard && remainingCard.rank === '2') {
            return { valid: false, message: "Tidak boleh menyisakan 1 kartu '2' (poker) di tangan!" };
        }
    }
    return { valid: true };
}


// -----------------------------------------------------------------
//
//               FUNGSI YANG BERUBAH ADA DI BAWAH INI
//
// -----------------------------------------------------------------


/**
 * --------------------------------
 * BAGIAN 1: FUNGSI HELPER BARU
 * --------------------------------
 * Helper BARU: Memanggil pemain (Bot atau Manusia)
 * (Dipisahkan dari triggerNextTurn untuk dipakai di setTimeout)
 */
function callNextPlayer(room, player, playerIndex) {
    // Cek jika room atau player tidak valid (misal room ditutup saat delay)
    if (!room || !player) {
        console.warn(`callNextPlayer dibatalkan, room atau player tidak ada.`);
        return;
    }

    if (player.isBot) {
        console.log(`Giliran Bot ${player.name} (Index ${playerIndex})`);
        
        // Jeda Bot (agar tidak terlalu instan)
        setTimeout(() => {
            // Cek lagi jika room masih ada SEBELUM bot jalan
            if (rooms[room.id]) { 
                runBotTurn(room, player, playerIndex);
            }
        }, 1000 + Math.random() * 1000); 

    } else {
        // Manusia
        const playerSocket = io.sockets.sockets.get(player.id);
        if (playerSocket) {
            playerSocket.emit('yourTurn');
        }
    }
}


/**
 * --------------------------------
 * BAGIAN 2: FUNGSI LAMA YANG DIMODIFIKASI
 * --------------------------------
 * Helper untuk memicu giliran berikutnya (OTAK DARI GAME - DIPERBARUI v4.1)
 * (Memperbaiki bug babak baru)
 */
function triggerNextTurn(roomId) {
    const room = rooms[roomId];
    
    // Validasi Awal: Cek jika room, gameState, atau playerStatus ada
    if (!room || !room.gameState || !room.gameState.playerStatus) {
        console.warn(`triggerNextTurn dibatalkan, room ${roomId} tidak valid atau game sudah selesai.`);
        return; 
    }

    let state = room.gameState;
    
    const prevPlayerIndex = state.currentPlayerIndex;
    const prevPlayerWon = (state.playerStatus[prevPlayerIndex] > 0);

    let nextPlayerIndex = state.currentPlayerIndex;
    let attempts = 0;
    
    // 1. Cari pemain berikutnya yang masih main (status 0)
    do {
        nextPlayerIndex = (nextPlayerIndex + 1) % state.settings.maxPlayers;
        attempts++;
        if (attempts > state.settings.maxPlayers * 2) {
             console.error(`Error Tak Terbatas di triggerNextTurn room ${roomId}. Menghentikan game.`);
             io.to(room.id).emit('displayError', 'Terjadi error state, game dihentikan.');
             cleanupRoom(room.id);
             return;
        }
    } while (state.playerStatus[nextPlayerIndex] > 0);

    // 2. Set giliran ke pemain baru
    state.currentPlayerIndex = nextPlayerIndex;
    const nextPlayer = room.players[nextPlayerIndex];

    // 4. Tentukan Status Teks & Kondisi Meja
    
    // Cek apakah ini babak baru?
    if (state.lastPlayerToPlay === nextPlayerIndex || prevPlayerWon) {
        
        console.log(`Babak baru di room ${roomId} (Penyebab: ${prevPlayerWon ? 'Waris' : 'Lingkaran'})`);
        
        if (state.isFirstTurn) {
            state.statusText = state.statusText + `\n\nGiliran ${nextPlayer.name} (Mulai Permainan)`;
            state.isFirstTurn = false;
        } else if (prevPlayerWon) {
            state.statusText = state.statusText + `\nGiliran ${nextPlayer.name} (Babak Baru)`;
        } else {
            state.statusText = `Giliran ${nextPlayer.name} (Babak Baru)`;
        }
        
        // KIRIM BROADCAST #1 (Status + Kartu di Meja (jika menang))
        broadcastGameState(roomId);
        
        // -- LOGIKA BARU: TUNDA PEMBERSIHAN MEJA --
        // Beri waktu 1.5 detik bagi klien untuk melihat kartu kemenangan
        setTimeout(() => {
            // Cek lagi jika room masih ada (penting!)
            const currentRoom = rooms[roomId];
            if (!currentRoom || !currentRoom.gameState) return; 

            // 1. Bersihkan meja
            currentRoom.gameState.currentPlayPile = [];
            currentRoom.gameState.lastPlayerToPlay = nextPlayerIndex;
            
            // 2. KIRIM BROADCAST #2 (Status + Meja Kosong)
            // (Kita set statusText lagi untuk memastikan klien sinkron)
            currentRoom.gameState.statusText = `Giliran ${nextPlayer.name} (Babak Baru)`;
            broadcastGameState(roomId);
            
            // 3. Panggil pemain berikutnya
            callNextPlayer(currentRoom, nextPlayer, nextPlayerIndex);
            
        }, 1500); // 1.5 detik jeda

    } else {
        // Ini adalah giliran MELAWAN (bukan babak baru)
        state.statusText = `Giliran ${nextPlayer.name}`;
        
        // KIRIM BROADCAST (Status + Kartu di Meja)
        broadcastGameState(roomId);
        
        // --- PERBAIKAN BUG RACE CONDITION ---
        // Beri jeda 50ms agar 'broadcastGameState' (paket 1)
        // sampai di klien SEBELUM 'yourTurn' (paket 2)
        setTimeout(() => {
             // Cek jika room masih ada
            if (rooms[roomId]) {
                callNextPlayer(room, nextPlayer, nextPlayerIndex);
            }
        }, 50);
    }
}


// -----------------------------------------------------------------
//
//              SISA FILE (TIDAK BERUBAH)
//
// -----------------------------------------------------------------

/**
 * Helper untuk "Adu 3"
 */
function find3sShowWinner(allPlayer3s) {
    const contenders = allPlayer3s.filter(p => p.threes.length > 0);
    if (contenders.length === 0) return null;
    contenders.sort((a, b) => b.threes.length - a.threes.length);
    const topCount = contenders[0].threes.length;
    const topContenders = contenders.filter(p => p.threes.length === topCount);
    if (topContenders.length === 1) {
        return topContenders[0];
    }
    topContenders.forEach(p => {
        p.high3Value = p.threes.sort((a, b) => b.value - a.value)[0].value;
    });
    topContenders.sort((a, b) => b.high3Value - a.high3Value);
    return topContenders[0];
}

// server.js

/**
 * Fungsi utama untuk setup game baru di server
 * DIPERBARUI: Menerima startingPlayerIndex untuk "Main Lagi"
 * @param {Room} room 
 * @param {number | null} startingPlayerIndex (null = Adu 3, 0-3 = Main Lagi)
 */
/**
 * Fungsi utama untuk setup game baru di server
 * DIPERBARUI: (Perbaikan Logika "Main Lagi" Kartu 3)
 * @param {Room} room 
 * @param {number | null} startingPlayerIndex (null = Adu 3, 0-3 = Main Lagi)
 */
function initializeGame(room, startingPlayerIndex = null) {
    const deck = createDeck();
    const shuffledDeck = shuffle(deck);
    
    const playerCount = room.settings.maxPlayers;
    const playerHands = [];
    for (let i = 0; i < playerCount; i++) {
        playerHands.push([]);
    }

    let discardPile = null;
    let cardIndex = 0;
    
    // (Logika bagi kartu - tidak berubah)
    if (playerCount === 4) {
        while (cardIndex < 52) {
            for (let i = 0; i < playerCount; i++) {
                playerHands[i].push(shuffledDeck[cardIndex]);
                cardIndex++;
            }
        }
    } else if (playerCount === 3) {
        while (cardIndex < 51) {
            for (let i = 0; i < playerCount; i++) {
                playerHands[i].push(shuffledDeck[cardIndex]);
                cardIndex++;
            }
        }
        discardPile = shuffledDeck[51];
    }

    // Sortir tangan server (agar 'find3sShowWinner' konsisten)
    playerHands.forEach(hand => hand.sort((a, b) => a.value - b.value));

    // --- PERUBAHAN LOGIKA DIMULAI DI SINI ---
    
    let showMessage = "";
    let gameStartIndex = 0;

    if (startingPlayerIndex === null) {
        // --- START NORMAL: JALANKAN ADU 3 ---
        console.log(`Room ${room.id}: Menjalankan Adu 3...`);
        let playerContributions = [];
        let showMessageHeader = "--- FASE BUANG KARTU 3 ---\n";

        for (let i = 0; i < playerCount; i++) {
            const hand = playerHands[i];
            const threesInHand = hand.filter(card => card.rank === '3');
            playerContributions.push({ 
                playerIndex: i,
                playerId: room.players[i].id,
                threes: threesInHand 
            });
            
            const playerName = room.players[i].name;
            const cardNames = threesInHand.map(c => c.id).join(', ') || "Tidak Punya";
            showMessageHeader += `Pemain ${playerName}: [ ${cardNames} ]\n`;
        }
        
        const winner = find3sShowWinner(playerContributions);
        if (winner === null) {
            console.error("ERROR! Tidak ada kartu 3 di deck?");
            return null; 
        }

        const winnerName = room.players[winner.playerIndex].name;
        showMessage = showMessageHeader + `\n---> Pemenang Adu 3: ${winnerName}\n` +
                      `Semua kartu 3 telah dibuang. Permainan dimulai oleh ${winnerName}.`;
        gameStartIndex = winner.playerIndex;

        // (PENTING) Buang kartu 3 HANYA JIKA ADA ADU 3
        console.log(`Room ${room.id}: Membuang kartu 3 (Adu 3).`);
        for (let i = 0; i < playerCount; i++) {
            playerHands[i] = playerHands[i].filter(card => card.rank !== '3');
        }

    } else {
        // --- START "MAIN LAGI": SKIP ADU 3 ---
        console.log(`Room ${room.id}: 'Main Lagi' dimulai. Juara 1 (Index ${startingPlayerIndex}) akan mulai.`);
        const winnerName = room.players[startingPlayerIndex].name;
        
        // PESAN BARU (KARTU 3 TIDAK DIBUANG)
        showMessage = `--- PERMAINAN BARU ---\nJuara 1 (${winnerName}) memulai permainan.\n(Kartu 3 dimainkan!)`;
        gameStartIndex = startingPlayerIndex;
        
        // JANGAN BUANG KARTU 3 DI SINI
        console.log(`Room ${room.id}: Melewati Adu 3 (Main Lagi). Kartu 3 tetap di tangan.`);
    }

    // --- BUAT GAME STATE PUBLIK ---
    const publicGameState = {
        roomId: room.id,
        settings: room.settings,
        players: room.players.map((p, index) => ({
            id: p.id,
            name: p.name,
            isBot: p.isBot,
            // Hitungan kartu sekarang sudah benar (dibuang atau tidak)
            cardCount: playerHands[index].length 
        })),
        currentPlayerIndex: gameStartIndex,
        lastPlayerToPlay: gameStartIndex,
        currentPlayPile: [],
        discardPile: discardPile,
        isFirstTurn: true,
        playerStatus: new Array(playerCount).fill(0),
        statusText: showMessage,
        hostId: room.hostId
    };

    room.gameState = publicGameState;
    room.secretHands = playerHands;

    return { publicGameState };
}

// ===================================
// LOGIKA UTAMA SOCKET.IO
// ===================================

io.on('connection', (socket) => {
  console.log(`🔌 Pemain terhubung: ${socket.id}`);

  socket.on('createRoom', () => {
    const roomId = generateRoomId();
    const newPlayer = {
      id: socket.id,
      name: "Player 1 (Host)",
      isHost: true,
      isReady: true,
      isBot: false,
    };
    const newRoom = {
      id: roomId,
      hostId: socket.id,
      players: [newPlayer],
      settings: {
        maxPlayers: 4,
        hintPair: true,
        hintCombo: true,
        sortTimer: 10,
        turnTimer: 10,
      },
      gameState: {},
      secretHands: [],
      lastGameWinnerIndex: 0
    };
    rooms[roomId] = newRoom;
    socket.join(roomId);
    console.log(`🚪 Room baru dibuat: ${roomId} oleh ${socket.id}`);
    socket.emit('roomJoined', newRoom);
  });

  socket.on('joinRoom', (data) => {
    const { roomId } = data;
    const room = rooms[roomId];
    if (!room) return socket.emit('displayError', 'Room tidak ditemukan.');
    
    if (room.gameState && Object.keys(room.gameState).length > 0) {
        return socket.emit('displayError', 'Game sudah dimulai, tidak bisa join.');
    }
    
    if (room.players.length >= room.settings.maxPlayers) {
      return socket.emit('displayError', 'Room sudah penuh.');
    }
    const newPlayer = {
      id: socket.id,
      name: `Player ${room.players.length + 1}`,
      isHost: false,
      isReady: false,
      isBot: false,
    };
    room.players.push(newPlayer);
    socket.join(roomId);
    console.log(`🤝 Pemain ${socket.id} join ke ${roomId}`);
    socket.emit('roomJoined', room);
    broadcastRoomUpdate(roomId);
  });

  socket.on('changeName', (data) => {
    const { newName } = data;
    if (!newName || newName.length === 0 || newName.length > 10) {
        return socket.emit('displayError', 'Nama tidak valid (Maks 10 karakter).');
    }
    const context = getPlayerAndRoom(socket.id);
    if (context) {
        context.player.name = newName;
        console.log(`✏️ Player ${socket.id} ganti nama: ${newName}`);
        broadcastRoomUpdate(context.room.id);
    }
  });

  socket.on('toggleReady', () => {
    const context = getPlayerAndRoom(socket.id);
    if (context && !context.player.isHost) {
        context.player.isReady = !context.player.isReady;
        console.log(`✔️ Player ${socket.id} status: ${context.player.isReady}`);
        broadcastRoomUpdate(context.room.id);
    }
  });

  socket.on('changeSetting', (data) => {
    const { setting, value } = data;
    const context = getPlayerAndRoom(socket.id);
    if (context && context.player.isHost) {
        const room = context.room;
        console.log(`⚙️ Host ${socket.id} ganti setting di ${room.id}: ${setting} -> ${value}`);
        
        if (setting === 'maxPlayers') {
            room.settings.maxPlayers = parseInt(value, 10);
            while (room.players.length > room.settings.maxPlayers) {
                const playerToKick = room.players.pop();
                if (playerToKick.isBot) {
                    console.log(`🤖 Bot ${playerToKick.name} dihapus karena ganti slot.`);
                } else {
                    console.log(`👤 Player ${playerToKick.name} di-kick karena ganti slot.`);
                    const kickSocket = io.sockets.sockets.get(playerToKick.id);
                    if (kickSocket) {
                        kickSocket.emit('displayError', 'Anda dikeluarkan host karena jumlah slot dikurangi.');
                        kickSocket.leave(room.id);
                    }
                }
            }
        } else if (setting === 'hintPair' || setting === 'hintCombo') {
            room.settings[setting] = Boolean(value);
        } else if (setting === 'sortTimer' || setting === 'turnTimer') {
            room.settings[setting] = parseInt(value, 10);
        }
        
        broadcastRoomUpdate(room.id);
    }
  });

  socket.on('addBot', (data) => {
    const { difficulty } = data;
    const context = getPlayerAndRoom(socket.id);
    if (context && context.player.isHost) {
        const room = context.room;
        if (room.players.length >= room.settings.maxPlayers) {
            return socket.emit('displayError', 'Room sudah penuh.');
        }
        
        const botName = `Bot ${difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}`;
        const botPlayer = {
            id: `bot_${Math.random().toString(36).substr(2, 9)}`,
            name: botName,
            isHost: false,
            isReady: true,
            isBot: true,
            difficulty: difficulty
        };
        
        room.players.push(botPlayer);
        console.log(`🤖 Host ${socket.id} tambah bot ke ${room.id}`);
        broadcastRoomUpdate(room.id);
    }
  });

  socket.on('kickPlayer', (data) => {
    const { playerIdToKick } = data;
    const context = getPlayerAndRoom(socket.id);
    if (context && context.player.isHost) {
        const room = context.room;
        const playerIndex = room.players.findIndex(p => p.id === playerIdToKick);
        
        if (playerIndex > -1) {
            const kickedPlayer = room.players[playerIndex];
            room.players.splice(playerIndex, 1);

            if (kickedPlayer.isBot) {
                console.log(`🤖 Host hapus bot ${kickedPlayer.name}`);
            } else {
                console.log(`👤 Host kick player ${kickedPlayer.name}`);
                const kickSocket = io.sockets.sockets.get(kickedPlayer.id);
                if (kickSocket) {
                    kickSocket.emit('displayError', 'Anda telah di-kick oleh Host.');
                    kickSocket.leave(room.id);
                }
            }
            broadcastRoomUpdate(room.id);
        }
    }
  });

  
socket.on('startGame', () => {
    const context = getPlayerAndRoom(socket.id);
    if (context && context.player.isHost) {
        const room = context.room;
        
        if (room.players.length < room.settings.maxPlayers) {
            return socket.emit('displayError', 'Pemain belum penuh.');
        }
        const allReady = room.players.every(p => p.isReady);
        if (!allReady) {
            return socket.emit('displayError', 'Belum semua pemain siap.');
        }

        console.log(`🚀 GAME MULAI DI ROOM ${room.id}! Mengocok kartu...`);
        
        // Panggil dengan 'null' untuk menjalankan Adu 3
        const gameData = initializeGame(room, null); 
        
        if (!gameData) {
            return io.to(room.id).emit('displayError', 'Gagal memulai game (Error Deck).');
        }

        const { publicGameState } = gameData;

        // Kirim 'gameStarted' ke semua pemain...
        room.players.forEach((player, index) => {
            if (!player.isBot) {
                const playerSocket = io.sockets.sockets.get(player.id);
                if (playerSocket) {
                    playerSocket.emit('gameStarted', {
                        myHand: room.secretHands[index],
                        publicState: publicGameState,
                    });
                }
            }
        });

        // --- INI PERBAIKAN UNTUK BUG ADU 3 ---
        setTimeout(() => {
            if (rooms[room.id]) {
                // JANGAN PANGGIL triggerNextTurn()
                // Panggil pemain pertama (pemenang Adu 3) secara manual
                const state = rooms[room.id].gameState;
                const startIndex = state.currentPlayerIndex; // Ini pemenang Adu 3
                const startPlayer = rooms[room.id].players[startIndex];
                
                console.log(`Memanggil giliran pertama (Adu 3) untuk: ${startPlayer.name}`);
                callNextPlayer(rooms[room.id], startPlayer, startIndex);
            }
        }, 2000);
    }
});
  
socket.on('playAgain', () => {
    const context = getPlayerAndRoom(socket.id);
    if (context && context.player.isHost && context.room.gameState) {
        const room = context.room;
        console.log(`Host memulai 'Play Again' di room ${room.id}`);
        
        room.gameState = {};
        room.secretHands = [];
        
        // --- INI PERBAIKAN UNTUK BUG MAIN LAGI ---
        
        // Panggil DENGAN index pemenang terakhir untuk SKIP Adu 3
        const gameData = initializeGame(room, room.lastGameWinnerIndex); 
        
        if (!gameData) {
            return io.to(room.id).emit('displayError', 'Gagal memulai game (Error Deck).');
        }

        const { publicGameState } = gameData;

        // Kirim 'gameStarted' ke semua pemain...
        room.players.forEach((player, index) => {
            if (!player.isBot) {
                const playerSocket = io.sockets.sockets.get(player.id);
                if (playerSocket) {
                    playerSocket.emit('gameStarted', {
                        myHand: room.secretHands[index],
                        publicState: publicGameState,
                    });
                }
            }
        });

        // Panggil Juara 1 secara manual
        setTimeout(() => {
            if (rooms[room.id]) {
                const state = rooms[room.id].gameState;
                const startIndex = state.currentPlayerIndex; // Ini Juara 1
                const startPlayer = rooms[room.id].players[startIndex];

                console.log(`Memanggil giliran pertama (Main Lagi) untuk: ${startPlayer.name}`);
                callNextPlayer(rooms[room.id], startPlayer, startIndex);
            }
        }, 2000);
    }
});

/**
         * -------------------------------------------
         * EVENT: BUAT GAME BOT (BARU - BYPASS LOBI)
         * -------------------------------------------
         */
        socket.on('createBotGame', (data) => {
            try {
                const { difficulty, maxPlayers } = data;
                const numPlayers = parseInt(maxPlayers, 10);
                const numBots = numPlayers - 1;

                // --- 1. Buat Room & Player Host ---
                const roomId = generateRoomId();
                const hostPlayer = {
                    id: socket.id,
                    name: "Player 1", // Nama bisa di-set "Anda" di klien
                    isHost: true,
                    isReady: true,
                    isBot: false,
                };
                const newRoom = {
                    id: roomId,
                    hostId: socket.id,
                    players: [hostPlayer],
                    settings: {
                        maxPlayers: numPlayers,
                        hintPair: false, // Default
                        hintCombo: false, // Default
                        sortTimer: 10,
                        turnTimer: 10, // (Timer tidak diimplementasikan, tapi ada)
                    },
                    gameState: {},
                    secretHands: [],
                    lastGameWinnerIndex: 0 // Game baru selalu mulai dari Adu 3
                };

                // --- 2. Konfigurasi Setting Sesuai Pilihan Bot ---
                if (difficulty === 'easy') {
                    newRoom.settings.hintPair = true;
                    newRoom.settings.hintCombo = true;
                } else if (difficulty === 'normal') {
                    newRoom.settings.hintPair = true;
                    newRoom.settings.hintCombo = false;
                }
                // (Hard = false, false - sudah default)

                // --- 3. Tambahkan Bot ---
                for (let i = 0; i < numBots; i++) {
                    const botName = `Bot ${difficulty.charAt(0).toUpperCase() + difficulty.slice(1)} ${i + 1}`;
                    const botPlayer = {
                        id: `bot_${Math.random().toString(36).substr(2, 9)}`,
                        name: botName,
                        isHost: false,
                        isReady: true, // Bot selalu siap
                        isBot: true,
                        difficulty: difficulty
                    };
                    newRoom.players.push(botPlayer);
                }

                // --- 4. Registrasi Room & Join ---
                rooms[roomId] = newRoom;
                socket.join(roomId);
                console.log(`🤖 Game Bot (bypass lobi) dibuat: ${roomId} oleh ${socket.id} (${numPlayers} pemain, ${difficulty})`);

                // --- 5. Mulai Game (Logika dari 'startGame') ---
                const gameData = initializeGame(newRoom, null); // null = jalankan Adu 3
                
                if (!gameData) {
                    // Ini terjadi jika 'find3sShowWinner' gagal
                    throw new Error('Gagal initializeGame (mungkin error Adu 3)');
                }

                const { publicGameState } = gameData;

                // Kirim 'gameStarted' HANYA ke host (player manusia)
                socket.emit('gameStarted', {
                    myHand: newRoom.secretHands[0], // Tangan host selalu index 0
                    publicState: publicGameState,
                });

                // Tunggu 2 detik (untuk baca Adu 3), lalu panggil giliran pertama
                setTimeout(() => {
                    if (rooms[roomId]) {
                        const state = rooms[roomId].gameState;
                        const startIndex = state.currentPlayerIndex; // Pemenang Adu 3
                        const startPlayer = rooms[roomId].players[startIndex];
                        
                        console.log(`Memanggil giliran pertama (Bot Game) untuk: ${startPlayer.name}`);
                        callNextPlayer(rooms[roomId], startPlayer, startIndex);
                    }
                }, 2000); // Jeda untuk Adu 3

            } catch (error) {
                console.error(`Error di createBotGame: ${error.message}`);
                socket.emit('displayError', 'Gagal membuat game bot. Coba lagi.');
            }
        });

  socket.on('playTurn', (data) => {
    const { cards: cardIdsToPlay } = data; 
    const context = getPlayerAndRoom(socket.id);
    if (!context) return;
    
    const { player, room } = context;
    const state = room.gameState;
    
    if (!state || !room.secretHands) return;

    const playerIndex = room.players.findIndex(p => p.id === player.id);
    if (state.currentPlayerIndex !== playerIndex) {
        return socket.emit('displayError', 'Bukan giliran Anda!');
    }
    
    const playerHand = room.secretHands[playerIndex];
    const cardsToPlay = playerHand.filter(card => cardIdsToPlay.some(id => id === card.id));
    
    if (cardsToPlay.length !== cardIdsToPlay.length) {
        return socket.emit('displayError', 'Kartu tidak valid (Cheating?)');
    }
    
    const newCombo = getComboDetails(cardsToPlay);
    if (newCombo.type === 'invalid') {
        return socket.emit('displayError', 'Kombinasi kartu tidak valid!');
    }
    
    const pokerCheck = isMoveValidAtauranPoker(playerHand, cardsToPlay);
    if (!pokerCheck.valid) {
        return socket.emit('displayError', pokerCheck.message);
    }
    
    const pileCombo = getComboDetails(state.currentPlayPile);
    if (!isComboValid(newCombo, pileCombo)) {
        return socket.emit('displayError', 'Kartu Anda tidak bisa mengalahkan kartu di meja.');
    }

    const isBombWin = (
        newCombo.isBomb &&
        pileCombo &&
        pileCombo.type === 'one-card' &&
        pileCombo.cards[0].rank === '2'
    );

    if (isBombWin) {
        console.log(`🔥 BOMB WIN: ${player.name} mengalahkan '2' tunggal!`);
        const results = [];
        room.players.forEach((p, index) => {
            if (index === playerIndex) {
                state.playerStatus[index] = 1;
                results.push({ name: p.name, rank: 1 });
            } else {
                state.playerStatus[index] = state.settings.maxPlayers;
                results.push({ name: p.name, rank: state.settings.maxPlayers });
            }
        });

        state.statusText = `🔥 ${player.name} MENANG DENGAN BOMB! 🔥`;
        state.currentPlayPile = newCombo.cards;
        
        room.lastGameWinnerIndex = playerIndex;
        broadcastGameState(room.id);
        io.to(room.id).emit('gameEnded', { results: results.sort((a,b) => a.rank - b.rank), reason: 'bomb' });
        
        return;
    }

    console.log(`👍 Aksi valid: ${player.name} main ${newCombo.type}`);
    
    state.currentPlayPile = newCombo.cards;
    state.lastPlayerToPlay = playerIndex;
    if (state.isFirstTurn) state.isFirstTurn = false;
    
    room.secretHands[playerIndex] = playerHand.filter(card => 
        !cardsToPlay.some(playedCard => playedCard.id === card.id)
    );
    
    if (room.secretHands[playerIndex].length === 0 && state.playerStatus[playerIndex] === 0) {
        console.log(`🎉 PEMENANG: ${player.name} selesai!`);
        const finishedCount = state.playerStatus.filter(s => s > 0).length;
        const newRank = finishedCount + 1;
        state.playerStatus[playerIndex] = newRank;
        state.statusText = `🎉 ${player.name} Selesai! (Juara ${newRank}). Giliran diwariskan.`;

        if (newRank === state.settings.maxPlayers - 1) {
            console.log(`Game di room ${room.id} Selesai (Normal).`);
            
            const loserIndex = state.playerStatus.findIndex(s => s === 0);
            if (loserIndex > -1) {
                state.playerStatus[loserIndex] = state.settings.maxPlayers;
            }
            
            const results = room.players.map((p, index) => ({
                name: p.name,
                rank: state.playerStatus[index]
            })).sort((a, b) => a.rank - b.rank);
            const winnerName = results[0].name;
            const winnerIndex = room.players.findIndex(p => p.name === winnerName);
            if (winnerIndex > -1) {
                room.lastGameWinnerIndex = winnerIndex; // <-- TAMBAHKAN INI
            }
            broadcastGameState(room.id);
            io.to(room.id).emit('gameEnded', { results: results, reason: 'normal' });
            return;
        }
    }

    triggerNextTurn(room.id);
  });

  socket.on('skipTurn', () => {
    const context = getPlayerAndRoom(socket.id);
    if (!context) return;

    const { player, room } = context;
    const state = room.gameState;

    if (!state) return;

    const playerIndex = room.players.findIndex(p => p.id === player.id);
    if (state.currentPlayerIndex !== playerIndex) {
        return socket.emit('displayError', 'Bukan giliran Anda!');
    }

    if (state.isFirstTurn || state.lastPlayerToPlay === playerIndex) {
        return socket.emit('displayError', 'Anda tidak boleh Skip di babak baru.');
    }

    console.log(`👍 Aksi valid: ${player.name} 'Skip'`);
    
    triggerNextTurn(room.id);
  });

  socket.on('disconnect', () => {
    console.log(`👋 Pemain terputus: ${socket.id}`);
    
    const context = getPlayerAndRoom(socket.id);
    if (context) {
        const { player, room } = context;
        
        if (room.gameState && Object.keys(room.gameState).length > 0 && room.secretHands.length > 0) {
            console.log(`Player ${player.name} disconnect mid-game from ${room.id}.`);
            
            io.to(room.id).emit('displayError', `Pemain ${player.name} keluar. Game dihentikan.`);
            io.to(room.id).emit('gameEnded', { 
                results: room.players.map(p => ({name: p.name, rank: 'N/A'})), 
                reason: 'disconnect' 
            });
            
            cleanupRoom(room.id);
            return;
        }

        const playerIndex = room.players.findIndex(p => p.id === player.id);
        if (playerIndex > -1) {
            room.players.splice(playerIndex, 1);
        }

        if (player.isHost) {
            console.log(`HOST ${socket.id} keluar dari ${room.id}. Room dibubarkan.`);
            socket.to(room.id).emit('displayError', 'Host telah keluar. Room dibubarkan.');
            cleanupRoom(room.id);
        } else {
            console.log(`Player ${socket.id} keluar dari lobi ${room.id}`);
            broadcastRoomUpdate(room.id);
        }
    }
  });

});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Server berjalan di http://localhost:${PORT}`);
});