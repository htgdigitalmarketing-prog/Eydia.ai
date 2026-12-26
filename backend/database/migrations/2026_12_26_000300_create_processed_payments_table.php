<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One row per gateway payment we have acted on, so a single razorpay_payment_id
 * can never be redeemed twice — across BOTH plan purchases and credit top-ups.
 * The UNIQUE index is the real guard; the other columns are for audit.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('processed_payments', function (Blueprint $table) {
            $table->id();
            $table->string('razorpay_payment_id')->unique();
            $table->string('purpose', 32);              // plan | credits | autopay
            $table->string('reference')->nullable();    // plan / pack uuid
            $table->unsignedBigInteger('tenant_id')->nullable();
            $table->unsignedBigInteger('amount_minor')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('processed_payments');
    }
};
