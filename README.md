# Weather MongoDB Project

Store weather readings (temperature, humidity, date) for multiple cities and analyze them using MongoDB aggregation.

## Requirements

- Node.js 18+
- MongoDB 5.0+ (7-day moving average uses `$setWindowFields`)

## Setup

1. Create a `.env` file with your MongoDB connection string:

```
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=weather
```

2. Install dependencies:

```
npm install
```

3. Seed sample data and run aggregations:

```
# Seed synthetic readings and run queries
npm run seed

# Or run without seeding (requires you to have data already)
npm start
```

## Data Model

- Collection: `readings`
- Document shape:

```
{
  city: String,
  temperature: Number,   // Celsius
  humidity: Number,      // percentage 0-100
  date: ISODate          // when reading was taken
}
```

Indexes:
- `{ city: 1, date: 1 }` for filtering and time-series style queries

## Aggregations

- Average temperature per city
- Hottest days overall (top 10 by max recorded temperature)
- Hottest day per city
- Temperature trends: daily average per city with 7-day moving average

All queries are implemented in `src/index.js` and printed using `console.table`.
