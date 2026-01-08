# Node.js Lambda with OpenTelemetry Log Enrichment

Lambda function that enriches logs with OpenTelemetry trace.id and span.id from Dynatrace instrumentation.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure Dynatrace Layer:
   - Edit `serverless.yml`
   - Add your Dynatrace OneAgent Lambda layer ARN in the `provider.layers` section
   - Find your layer ARN in the Dynatrace console or AWS Lambda Layers

3. Deploy:
```bash
npm run deploy
```

## Usage

Invoke the function:
```bash
# With serverless
npm run invoke -- --data '{"pokemon": "pikachu"}'

# Or via AWS CLI
aws lambda invoke --function-name <function-name> --payload '{"pokemon": "charizard"}' response.json
```

View logs:
```bash
npm run logs
```

## Environment Variables

- `LOG_LEVEL`: Log level (default: `info`)
- `FETCH_TIMEOUT_MS`: API request timeout in milliseconds (default: `500`)
- `PINO_PRETTY`: Enable pretty logging for local testing (default: `false`)

## OpenTelemetry Integration

The function uses `@opentelemetry/api` to extract trace context from the Dynatrace OneAgent layer. Logs are automatically enriched with:
- `trace.id`: OpenTelemetry trace ID
- `span.id`: OpenTelemetry span ID

## Clean Up

Remove the deployed resources:
```bash
npm run remove
```
