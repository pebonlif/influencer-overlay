# Influencer stream overlay

A character that reacts live to YouTube chat commands (`!dance`, `!wave`, `!jump`, `!spin`, `!cheer`) and to webhooks.

- Full page: `/`
- Transparent stream overlay: `/?overlay`
- Webhook: `POST /webhook` with JSON `{"action":"dance","from":"name","message":"optional text"}`
- Status: `/status`

Setting: `YT_VIDEO` = your YouTube live stream link or video ID.

Start: `npm start`
