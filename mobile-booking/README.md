# Field visits · React Native and TypeScript

> **Business decision** · [Try the scenario](https://nitinnp.github.io/engineering-portfolio/#demo-mobile-booking)
>
> A field service dispatcher risks sending two crews to one visit if a customer rebooks after a connection drops. Should the app retry the original reservation or release the time slot?
>
> **Pilot metric** · Share of interrupted bookings recovered with exactly one confirmed visit.
>
> **Implementation** · The [TypeScript reducer](booking.ts) records the simulated reservation before dropping the reply. It locks the selected slot until confirmation. The [retry tests](test/booking.test.ts) cover three attempts for one visit and a competing request for the same slot.

A dropped response leaves a visitor unsure whether an appointment was booked. [Try the browser version](https://nitinnp.github.io/engineering-portfolio/mobile/). Choose a time, simulate a lost response, then retry. The simulated server receives two attempts and records one visit.

[App.tsx](App.tsx) renders the same workflow on web, iOS and Android.

## Recover without a second booking request

Select **11:30 AM** and **Simulate a lost response**. The simulated server holds VISIT-042. The app keeps the time locked and withholds the receipt until a matching response arrives.

| Customer action | Booking requests | Status checks | Confirmed visits |
| --- | ---: | ---: | ---: |
| Retry confirmation | 2 | 0 | 1 |
| Look up existing visit | 1 | 1 | 1 |

The confirmation takes the button’s place and shows the Tuesday time, request ID and recovery path. A read-only check must find exactly one reservation matching both ID and slot. Missing, mismatched or duplicate records keep the request unresolved. Reset to compare both paths.

## Run

Run `npm run test:offline` with Node 22.13+ to exercise the reducer, receipt and lookup logic before installing dependencies. Node strips TypeScript syntax for this command. Use the separate type check below for compile-time validation.

Use Node 22, npm and a compatible Expo development environment.

```sh
npm install
npm run typecheck
npm test
npm run build
npm run bundle
npm start
```

The web export uses a base path for the hosted preview. The native export creates JavaScript bundles for iOS and Android. Device testing, signed builds and store distribution are separate release activities.

All appointments are synthetic and reset with the session. A real booking API needs a durable request ID per operation, a unique slot constraint, server-side concurrency control, time-zone conversion and a way to query a pending reservation after an app restart.
