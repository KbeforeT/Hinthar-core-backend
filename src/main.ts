import { ValidationPipe } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger"
import { AppModule } from "./app.module"

async function bootstrap() {
  const app = await NestFactory.create(AppModule)

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3001")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean)

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  })

  app.setGlobalPrefix("api/v1")

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    })
  )

  const config = new DocumentBuilder()
    .setTitle("Hinthar Core API")
    .setDescription("Gate Check-In, Students, Auth & School Core Endpoints")
    .setVersion("1.0")
    .addBearerAuth()
    .build()
  const document = SwaggerModule.createDocument(app, config)
  SwaggerModule.setup("api/docs", app, document)

  const port = Number(process.env.PORT) || 8000
  await app.listen(port, "0.0.0.0")
  console.log(`Hinthar Core Backend running at http://localhost:${port}/api/v1`)
  console.log(`API Docs (Swagger) at http://localhost:${port}/api/docs`)
}
bootstrap()
