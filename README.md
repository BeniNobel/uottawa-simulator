# uOttawa Simulator

**uOttawa Simulator** is an unofficial, walkable version of the University of Ottawa campus. Explore the main campus and Lees in your browser, ride a bike, and meet other players.

## Features

- Explore campus buildings, paths, green spaces, and O-Train stations.
- Walk or bike through a world shaped by map and terrain data.
- Experience Ottawa time, weather, and lighting.
- Play with others through guest multiplayer, tag, and fountain-hop challenges.
- Navigate with a minimap and place names.

## Tech Stack

- **Three.js and TypeScript** render the world and handle movement.
- **Vite** builds the browser application.
- **Python** prepares and packs the map, terrain, and building data.
- **Cloudflare Workers and Durable Objects** run multiplayer and leaderboards.

## Data and Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL.
- Terrain and roof measurements use Ontario’s Ottawa–Gatineau LiDAR datasets under the [Open Government Licence – Ontario](https://www.ontario.ca/page/open-government-licence-ontario).
- DRAPE imagery and building photos informed selected visual details. Raw imagery and LiDAR are not shipped with the site.
- Inspired by Matthew Yu’s [Stanford Simulator](https://github.com/matthewyuart/stanford-simulator).

Not affiliated with the University of Ottawa.
