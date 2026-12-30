<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Private feedback captured by the QR Review Assistant for LOW ratings (1–3★).
 * These are intentionally NOT posted to Google — they are kept for the business
 * owner only, so unhappy customers are handled privately while happy ones (4–5★)
 * are guided to post a public Google review.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('gbp_private_feedback', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->unsignedBigInteger('tenant_id')->index();
            $table->unsignedBigInteger('gbp_location_id')->nullable()->index();
            $table->unsignedTinyInteger('rating');
            $table->text('comment')->nullable();
            $table->string('author_name')->nullable();
            $table->boolean('seen')->default(false);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('gbp_private_feedback');
    }
};
