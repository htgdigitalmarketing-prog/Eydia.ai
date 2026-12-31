<?php

namespace App\Console\Commands;

use App\Modules\Billing\Services\SubscriptionNotifier;
use Illuminate\Console\Command;

/**
 * Daily subscription lifecycle check: updates expired statuses and generates
 * renewal reminders / expiry notifications for every tenant and the super admin.
 * Runs with no user logged in (scheduled). Safe to run repeatedly — duplicate
 * notifications for the same event + billing period are ignored.
 *
 * Needs the host cron:  * * * * * php /path/artisan schedule:run
 */
class CheckSubscriptions extends Command
{
    protected $signature = 'subscriptions:check';
    protected $description = 'Generate subscription expiry reminders and update statuses';

    public function handle(SubscriptionNotifier $notifier): int
    {
        $result = $notifier->runDaily();

        $this->info(sprintf(
            'Subscriptions checked: %d, reminders: %d, expired: %d.',
            $result['checked'],
            $result['reminders'],
            $result['expired'],
        ));

        return self::SUCCESS;
    }
}
