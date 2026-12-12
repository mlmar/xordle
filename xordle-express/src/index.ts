import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import path from 'path';
import './util/WordUtil';
import socketServer from './socket/SocketServer';
import { browserSession } from './socket/BrowserSession';

const app = express();
const isDev = Boolean(process.env.DEV);
const defaultOrigins = isDev ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : ['https://www.xordle.app'];
const browserSessionOptions = {
    origins: new Set(process.env.CORS_ORIGIN ? [process.env.CORS_ORIGIN] : defaultOrigins),
    secure: !isDev,
};

app.use(
    cors({
        origin: process.env.CORS_ORIGIN,
        credentials: true,
        optionsSuccessStatus: 200,
        allowedHeaders: ['Content-Type'],
    }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.post('/api/session', browserSession(browserSessionOptions));

const port = process.env.PORT || 3300;
const server = app.listen(port, () => {
    console.log('Listening on', port);
});

socketServer(server, browserSessionOptions);

if (!isDev) {
    console.log('Serving production directory');
    const REACT_DIRECTORY = '../xordle-vite/dist';

    app.use(express.static(path.join(__dirname, REACT_DIRECTORY)));
    app.get('/*', (req, res) => {
        res.sendFile(path.join(__dirname, REACT_DIRECTORY, 'index.html'));
    });
}
