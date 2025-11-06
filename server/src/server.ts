import express, { Request, Response, NextFunction } from "express"
import cors from "cors"
import axios from "axios"
import dotenv from "dotenv"
import { Pool } from "pg"

dotenv.config({ quiet: true })

const app = express()
const PORT = process.env.PORT || 3001
const MAX_NAME_LENGTH = 30
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY!

// Database connection setup
const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_DATABASE,
    password: process.env.DB_PASSWORD,
    port: parseInt(process.env.DB_PORT || "5432"),
})

// Create players table if it doesn't exist
const createTable = async () => {
    const client = await pool.connect()
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS players (
                id SERIAL PRIMARY KEY,
                name VARCHAR(${MAX_NAME_LENGTH}) NOT NULL UNIQUE,
                clicks INTEGER NOT NULL
            );
        `)
        console.log("Players table is ready.")
    } catch (err) {
        console.error("Error creating players table:", err)
    } finally {
        client.release()
    }
}

createTable()

app.use(cors())
app.use(express.json())

app.get("/", (req: Request, res: Response) => {
    res.send("The clickToRank API server is running!")
})

interface ClicksUpdateRequest {
    newClicks: number
    name: string
    turnstileToken?: string
}

const tokenExpiryTimeMinutes = 10
const tokenExpiryTime = tokenExpiryTimeMinutes * 60 * 1000
const tokenCoolDownTime = 400
let reusableTokens: ReusableToken[] = []
interface ReusableToken {
    token: string
    lastUsed: number
    numberOfUses: number
}
const rateLimitPerMinute = 20
const verifyTurnstile = async (req: Request, res: Response, next: NextFunction) => {
    const token = req.body.turnstileToken
    const foundToken: ReusableToken | undefined = reusableTokens.find((x) => x.token === token)
    if (foundToken) {
        if (foundToken.numberOfUses >= rateLimitPerMinute * tokenExpiryTimeMinutes) {
            reusableTokens = reusableTokens.filter((x) => x.token !== token)
            return res.status(429).send("Too many requests. Please try again later.")
        }
        if (Date.now() - foundToken.lastUsed < tokenCoolDownTime) {
            return res.status(429).send("Too many requests. Please try again later.")
        } else {
            foundToken.lastUsed = Date.now()
            foundToken.numberOfUses++
            return next()
        }
    } else {
        console.log("foundToken not found")
    }

    if (!token) {
        return res.status(400).send("Turnstile token is missing.")
    }

    try {
        const response = await axios.post(
            "https://challenges.cloudflare.com/turnstile/v0/siteverify",
            `secret=${encodeURIComponent(TURNSTILE_SECRET_KEY)}&response=${encodeURIComponent(
                token
            )}`,
            {
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                },
            }
        )

        const { success } = response.data
        if (success) {
            reusableTokens.push({ token, lastUsed: Date.now(), numberOfUses: 1 })
            setTimeout(() => {
                reusableTokens = reusableTokens.filter((x) => x.token !== token)
            }, tokenExpiryTime)
            next()
        } else {
            res.status(401).send("Turnstile verification failed.")
        }
    } catch (error) {
        console.error("Turnstile verification error:", error)
        res.status(500).send("Error verifying Turnstile token.")
    }
}

app.get("/players", async (req: Request, res: Response) => {
    console.log("/players")
    try {
        const result = await pool.query("SELECT * FROM players ORDER BY clicks DESC")
        res.status(200).json(result.rows)
    } catch (err) {
        console.error("Error fetching players:", err)
        res.status(500).send("Error fetching players.")
    }
})

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value))
}

app.post("/update", verifyTurnstile, async (req: Request, res: Response) => {
    console.log("/update")
    const clicksUpdateRequest = req.body as ClicksUpdateRequest

    if (
        !clicksUpdateRequest ||
        typeof clicksUpdateRequest.newClicks !== "number" ||
        typeof clicksUpdateRequest.name !== "string"
    ) {
        return res.status(400).send("Invalid request body")
    }

    const { newClicks, name } = clicksUpdateRequest
    const sanitizedName = name.slice(0, MAX_NAME_LENGTH)

    const client = await pool.connect()
    try {
        await client.query("BEGIN")

        const existingPlayer = await client.query("SELECT * FROM players WHERE name = $1", [
            sanitizedName,
        ])

        if (existingPlayer.rows.length > 0) {
            const currentClicks = existingPlayer.rows[0].clicks
            const updatedClicks = currentClicks + clamp(newClicks, 0, 21)
            await client.query("UPDATE players SET clicks = $1 WHERE name = $2", [
                updatedClicks,
                sanitizedName,
            ])
        } else {
            await client.query("INSERT INTO players (name, clicks) VALUES ($1, $2)", [
                sanitizedName,
                clamp(newClicks, 0, 21),
            ])
        }

        await client.query("COMMIT")
        res.sendStatus(200)
    } catch (err) {
        await client.query("ROLLBACK")
        console.error("Error updating player:", err)
        res.status(500).send("Error updating player.")
    } finally {
        client.release()
    }
})

app.listen(PORT, () => {
    console.log(`Server is running at http://localhost:${PORT}`)
})
