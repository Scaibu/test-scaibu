# Consultation Desk

A practice project with a customer app (Flutter for Android and web), a guide desk (a web page), an Express API and MongoDB. All names, prices and bookings are fictional. You need Node.js 20.19 or later, the latest stable Flutter SDK (the Android folder was created with Flutter 3.50), Chrome, and the Android SDK to build the APK. You don't need to install MongoDB.

## Terminal 1: database

```sh
cd api
npm install
npm run db
```

The first run downloads MongoDB, so it can take a few minutes. It runs as a single-node replica set on port 27018 and keeps its data in `api/.data`. To use your own replica set, skip `npm run db` and set `MONGO_URL` for the commands below.

## Terminal 2: API

```sh
cd api
npm run seed
npm start
```

`npm run seed` deletes the project's data and restores the sample data. The API runs at http://127.0.0.1:8080 and the guide desk at http://127.0.0.1:8080/desk/.

| Setting | Default | Purpose |
| --- | --- | --- |
| `MONGO_URL` | Local database on port 27018 | Database address. It must be a replica set |
| `DB_NAME` | `consultation_desk` | Database name |
| `PORT` | `8080` | API port |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to accept other devices or when hosting |
| `WEB_ORIGINS` | The two local Flutter addresses | Websites allowed to call the API, separated by commas |

## Terminal 3: customer app on the web

```sh
cd app
flutter pub get
flutter run -d chrome --web-hostname localhost --web-port 5173
```

Use the menu at the top right to switch between the two sample customers, Asha and Ravi.

## Customer app on Android

```sh
cd app
flutter build apk --release --dart-define=API_ORIGIN=https://your-api-address
```

The APK is saved in `app/build/app/outputs/flutter-apk/`. The settings icon in the app changes the server address after installation. A phone cannot reach the API at 127.0.0.1 on your computer.

## API

Send `x-customer-id: asha` or `x-customer-id: ravi` with customer requests. Guide requests don't need it.

| Request | Purpose |
| --- | --- |
| `GET /guides` | List guides and their current prices |
| `GET /guides/:id/slots` | List a guide's upcoming slots |
| `GET /guides/:id/desk` | Show a guide's sessions, price and expected income |
| `POST /guides/:id/price` with `{"pricePaise": 59900}` | Change a guide's price |
| `GET /me` | Show the customer and wallet balance |
| `GET /ledger` | List the customer's wallet entries |
| `GET /bookings` | List the customer's bookings |
| `POST /bookings` with `{"slotId": "..."}` | Book a slot and pay from the wallet |
| `POST /bookings/:id/cancel` | Cancel a booking and refund it |
| `POST /bookings/:id/reschedule` with `{"slotId": "..."}` | Move a booking to another slot with the same guide |

`POST /bookings` also accepts `expectedPricePaise`. If the guide's price differs, nothing is charged and the reply is 409.

Cancelling and moving are allowed until two hours before the start. A booking keeps the price paid, can be moved twice, and can only move to a free slot with the same guide that starts at least two hours from now.

## Existing data

On every start the API repairs data written by the earlier version: it records the price paid on each booking, frees slots held by cancelled bookings, refunds charges that never became a booking or were refunded short, and makes each balance equal its wallet entries. It never takes money back; over-refunds are only logged as `Repair:` warnings. Stop any copy of the old API first and back up the database.

## Tests

```sh
cd api
npm test
```

The tests start their own temporary database and API, so they do not touch your data.

Money is stored in paise, so 59900 means Rs 599. Times are stored in UTC.
