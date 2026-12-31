<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Super-admin configurable settings for subscription reminders: which days
 * before expiry to remind, and the optional platform WhatsApp sender/template
 * used to also push reminders over WhatsApp. Singleton (id = 1).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('subscription_settings', function (Blueprint $table) {
            $table->id();
            $table->json('reminder_days')->nullable();          // e.g. [15, 7, 3, 1]
            $table->boolean('whatsapp_enabled')->default(false);
            $table->string('whatsapp_phone_uuid')->nullable();  // which connected number sends
            $table->string('whatsapp_template')->nullable();
            $table->string('whatsapp_language', 10)->default('en');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('subscription_settings');
    }
};
