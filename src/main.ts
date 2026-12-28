import "reflect-metadata"
import { ValidationPipe } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger"
import helmet from "helmet"
import { AppModule } from "./app.module"
import { getJwtSecret } from "./common/jwt-auth.guard"

async function bootstrap() {
  getJwtSecret()
  const app = await NestFactory.create(AppModule)
  app.use(helmet())
  app.enableCors({
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : true,
    credentials: true,
  })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Hinthar School Management System API (v2 SSOT)")
    .setDescription("Normalized Single Source of Truth API matching ER Diagram, Class Diagram & Swimlanes.")
    .setVersion("2.0.0")
    .addBearerAuth()
    .build()
  const document = SwaggerModule.createDocument(app, swaggerConfig)
  SwaggerModule.setup("docs", app, document)

  const port = Number(process.env.PORT || 3001)
  await app.listen(port)
}

void bootstrap()
