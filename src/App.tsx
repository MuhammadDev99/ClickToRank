import { signal } from "@preact/signals-react"
import "./App.css"
import { useEffect, useRef, useState } from "react"
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile"

interface ClickPlayer {
    name: string
    clicks: number
    id: number
}

interface ClicksUpdateRequest {
    newClicks: number
    name: string
    turnstileToken?: string
}

const LOCAL_HOST_KEY_NAME = "PlayerName"
const API_BASE_URL = "http://localhost:3001"
const MAX_NAME_LENGTH = 30
const TURNSTILE_SITE_KEY = "0x4AAAAAAB_fuADsmSvfWPGC"

const players = signal<ClickPlayer[]>([])
async function UpdatePlayers() {
    const response = await fetch(API_BASE_URL + "/players")
    players.value = response.ok ? ((await response.json()) as ClickPlayer[]) : []
    const foundPlayer = players.value.find((x) => x.name === playerName.value)
    if (foundPlayer) {
        clicksNumber.value = foundPlayer.clicks
    }
}

function GetNameFromLocalHost() {
    const playerNameRaw = localStorage.getItem(LOCAL_HOST_KEY_NAME)
    const playerName = playerNameRaw ? JSON.parse(playerNameRaw) : "Anonymous"
    return playerName
}
const LOCAL_HOST_TOKEN_KEY = "TurnstileToken"
function GetTokenFromLocalHost() {
    try {
        const tokenRaw = localStorage.getItem(LOCAL_HOST_TOKEN_KEY)
        const token = tokenRaw ? JSON.parse(tokenRaw) : undefined
        return token
    } catch {
        return undefined
    }
}
const playerName = signal<string>(GetNameFromLocalHost())
const clicksNumber = signal<number>(0)
const isChangingName = signal<boolean>(false)
const clicksUpdateRequest = signal<ClicksUpdateRequest>({ name: playerName.value, newClicks: 0 })
const turnstileToken = signal<string | undefined>(GetTokenFromLocalHost())
const lastSyncStatus = signal<number>(200)

function SyncClicks() {
    console.log("SyncClicks")
    if (clicksUpdateRequest.value.newClicks === 0) return

    fetch(API_BASE_URL + "/update", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            ...clicksUpdateRequest.value,
            turnstileToken: turnstileToken.value,
        }),
        keepalive: true, // Ensures the request completes even if the page is closed
    }).then((response) => {
        lastSyncStatus.value = response.status
    })
    clicksUpdateRequest.value = { ...clicksUpdateRequest.value, newClicks: 0 }
}

function ClickIncrement() {
    clicksNumber.value++
    clicksUpdateRequest.value = {
        name: playerName.value,
        newClicks: clicksUpdateRequest.value.newClicks + 1,
    }
    const currentPlayer = players.value.find((x) => x.name === playerName.value)
    if (currentPlayer) {
        players.value = players.value.map((player) =>
            player.name === playerName.value ? { ...player, clicks: player.clicks + 1 } : player
        )
    } else {
        players.value = [
            ...players.value,
            { name: playerName.value, clicks: clicksNumber.value, id: Date.now() },
        ]
    }
}

function TruncateString(str: string, num: number) {
    if (str.length > num) {
        return str.slice(0, num) + "..."
    } else {
        return str
    }
}

function App() {
    const turnstileRef = useRef<TurnstileInstance>(null)
    useEffect(() => {
        if (turnstileToken.value) {
            localStorage.setItem(LOCAL_HOST_TOKEN_KEY, JSON.stringify(turnstileToken.value))
        }
    }, [turnstileToken.value])
    useEffect(() => {
        console.log(turnstileRef.current)
        if (lastSyncStatus.value !== 200) {
            turnstileRef.current?.reset()
            turnstileToken.value = undefined
        }
    }, [lastSyncStatus.value])
    useEffect(() => {
        UpdatePlayers()
        const intervalId = setInterval(() => {
            SyncClicks()
        }, 3000)

        return () => {
            clearInterval(intervalId)
        }
    }, [])

    useEffect(() => {
        const handleBeforeUnload = () => {
            SyncClicks()
        }

        window.addEventListener("beforeunload", handleBeforeUnload)

        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload)
        }
    }, [])

    useEffect(() => {
        localStorage.setItem(LOCAL_HOST_KEY_NAME, JSON.stringify(playerName.value))
    }, [playerName.value])

    useEffect(() => {
        const foundPlayer = players.value.find((x) => x.name === playerName.value)
        clicksNumber.value = foundPlayer ? foundPlayer.clicks : 0
    }, [playerName.value])

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Enter") {
            isChangingName.value = false
        }
    }

    const rankedPlayers = players.value.sort((a, b) => b.clicks - a.clicks)
    const rankedPlayersTop1000 = rankedPlayers.slice(0, 1000)

    return (
        <div className="container">
            <div className="leaderboard-container">
                <h2 className="leaderboard-title">Leaderboard</h2>
                <div className="players-ranks">
                    {rankedPlayersTop1000.map((player, index) => (
                        <div className="player-card" key={player.id}>
                            <p className="player-name">
                                <span>{index + 1}.</span> {TruncateString(player.name, 16)}
                            </p>
                            <p className="player-clicks">{player.clicks}</p>
                        </div>
                    ))}
                </div>
            </div>
            <div className="user-stats-container">
                <h2 className="user-stats-title">Your Stats</h2>
                <p className="clicks-number">{clicksNumber.value}</p>
                <button className="click-button" onClick={ClickIncrement}>
                    Click To Rank!
                </button>
                {!turnstileToken.value && (
                    <div style={{ margin: "1rem" }}>
                        <Turnstile
                            ref={turnstileRef}
                            siteKey={TURNSTILE_SITE_KEY}
                            onSuccess={(token) => (turnstileToken.value = token)}
                        />
                    </div>
                )}

                {isChangingName.value ? (
                    <div className="name-editor">
                        <input
                            className="name-input"
                            placeholder="Enter your name..."
                            value={playerName.value}
                            onChange={(e) => (playerName.value = e.target.value)}
                            onKeyDown={handleKeyDown}
                            maxLength={MAX_NAME_LENGTH}
                        />
                        <button
                            className="secondary-button"
                            onClick={() => (isChangingName.value = false)}
                        >
                            Update
                        </button>
                    </div>
                ) : (
                    <div className="name-display">
                        <p className="current-player-name">
                            {TruncateString(playerName.value, 20)}
                        </p>
                        <button
                            className="secondary-button"
                            onClick={() => (isChangingName.value = true)}
                        >
                            Change Name
                        </button>
                    </div>
                )}
            </div>
        </div>
    )
}

export default App
