<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * In-app subscription notifications for the super admin (all clients) and each
 * client (own subscription only). The unique index prevents duplicate reminders
 * for the same subscription + event within one billing period.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('subscription_notifications', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('tenant_id')->nullable()->constrained('tenants')->cascadeOnDelete();
            $table->foreignId('subscription_id')->nullable()->constrained('subscriptions')->nullOnDelete();
            // admin = goes to the super admin; client = goes to the tenant.
            $table->string('audience', 10)->default('client');
            // reminder_15 | reminder_7 | reminder_3 | reminder_1 | expired | renewed | manual
            $table->string('event', 20);
            $table->string('title');
            $table->text('body')->nullable();
            $table->json('data')->nullable();
            // The subscription period this notification belongs to (dedupe key); a
            // new period after renewal lets the same reminder fire again.
            $table->date('period_end')->nullable();
            $table->timestamp('read_at')->nullable();
            $table->timestamps();

            $table->unique(['subscription_id', 'audience', 'event', 'period_end'], 'sub_notif_dedupe');
            $table->index(['audience', 'tenant_id', 'read_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('subscription_notifications');
    }
};
