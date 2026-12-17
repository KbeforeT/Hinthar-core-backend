import { ValidationPipe } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger"
import { json, urlencoded } from "express"
import helmet from "helmet"
import { AppModule } from "./app.module"
import { getJwtSecret } from "./common/jwt-secret"
import { requestIdMiddleware } from "./common/middleware/request-id.middleware"

async function bootstrap() {
  getJwtSecret() // fail fast if JWT_SECRET is missing/weak
  const isProd = process.env.NODE_ENV === "production"
  const app = await NestFactory.create(AppModule)
  app.use(json({ limit: "10mb" }))
  app.use(urlencoded({ extended: true, limit: "10mb" }))
  app.use(requestIdMiddleware)
  app.use(helmet())
  app.enableShutdownHooks()
  app.getHttpAdapter().getInstance().set("trust proxy", 1)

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

  if (!isProd) {
  const config = new DocumentBuilder()
    .setTitle("Hinthar Core API")
    .setDescription("Gate Check-In, Students, Auth & School Core Endpoints")
    .setVersion("1.0")
    .addBearerAuth()
    .build()
  const document = SwaggerModule.createDocument(app, config)
  SwaggerModule.setup("api/docs", app, document)
  }

  const port = Number(process.env.PORT) || 8000
  await app.listen(port, process.env.HOST || (isProd ? "127.0.0.1" : "0.0.0.0"))
  console.log(`Hinthar Core Backend running at http://localhost:${port}/api/v1`)
  if (!isProd) {
    console.log(`API Docs (Swagger) at http://localhost:${port}/api/docs`)
  }
}
bootstrap()
