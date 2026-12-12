# xordle

See the [roadmap](ROADMAP.md) for planned changes, their order, and links to implementation plans and pull requests.

<img width="2862" height="1382" alt="image" src="https://github.com/user-attachments/assets/cbe8b17f-9395-410d-951c-448517ecccf2" />
<img width="2862" height="1382" alt="image" src="https://github.com/user-attachments/assets/a675d563-07ba-43c8-ac7b-bbe48c37fd27" />

- Hosted on Google Cloud Run at [xordle.app](https://www.xordle.app)
- Create rooms and play Wordle against your friends
- Adjustable settings for:
    - Guess timer (Oldest word is removed from your board)
    - Stopping at first winnner
    - Winning by least attempts
    - Game timer (2 minute game time limit for all players)
    - Six Attemtps (Players are only allowed 6 attempts)
    - Chain (The word from the last game is the first word for the next game)
- UI buit with **React** (Vite)
- Backend built with **NodeJS** (Express)
- Client and server state communication with **WebSocket**

## Local development

Run `DEV=true npm run dev:server` and `npm run dev:client`, then open
`http://localhost:3000`. Vite forwards the session endpoint and WebSocket from
the same origin. Set `XORDLE_DEV_SERVER` when the local backend does not use port 3300.

Production serves the app and WebSocket on the same HTTPS origin.
`CORS_ORIGIN` overrides the trusted browser origin, which defaults to
`https://www.xordle.app`. Leave `DEV` unset in production. Roll out the client
and server together and refresh older tabs. Rooms and seats live in the
server process that created them, so rejoining requires reaching that process.
