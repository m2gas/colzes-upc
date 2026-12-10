# Colzes · X launch video (Remotion)

Two 41 s cuts (1920×1080, 60 fps): `Colzes-CA` and `Colzes-EN`.

```bash
npm i
npx tsx scripts/build-exam.ts   # demo Practice Exam via src/practice-exam-page.ts → src/exam-data.json
npx remotion studio             # preview
./scripts/render.sh CA EN       # → out/colzes-x-launch-{CA,EN}.mp4 (H.264, yuv420p, faststart, no audio)
```

The exam questions are original; citations are real CC0 UPCommons metadata. See `docs/decision-log.md` (2026-12-10).
