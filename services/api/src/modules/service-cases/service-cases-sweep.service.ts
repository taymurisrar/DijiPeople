import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ServiceCasesService } from './service-cases.service';

/*
 * DP-MASTER WP-13.S5. Looks for service-case clocks whose time has come. The breach and each escalation
 * level are claimed with a conditional update inside the service, so two instances or two passes act once.
 */
@Injectable()
export class ServiceCasesSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ServiceCasesSweepService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly cases: ServiceCasesService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.cases
        .sweepSla()
        .catch((e: unknown) =>
          this.logger.warn(
            `SLA sweep failed: ${e instanceof Error ? e.message : 'unknown error'}`,
          ),
        );
    }, 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
